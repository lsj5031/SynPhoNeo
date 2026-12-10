#!/usr/bin/env bash
# Records the app's moves as real frames, for a person to look at (not a test).
#
#   scripts/motion-capture.sh                 # every move
#   scripts/motion-capture.sh lightbox-open   # one of them
#   KEEP=1 scripts/motion-capture.sh          # keep the raw frames too
#
# For each move it opens the app on the Windows development host at 1280 x 860, raises
# it, and runs `scripts/motion-grab` beside it — a grab that copies the window's place
# on the screen, so what it records is what the eye sees (a window asked to paint
# itself answers black once a text field has the caret). The grab samples every
# 16.7 ms and keeps every frame whose pixels changed, with the time of each; how fast
# the host could present them is in each CSV's `gap_ms` (16.7 ms on an unlocked host).
# Presses reach the app; keystrokes need the window to have the keyboard, and a locked
# machine gives it to the lock screen. `scripts/motion_frames.py` then cuts the frames of
# the move the test marked and writes `docs/motion/<move>.gif` (and `.png`, an APNG
# with the real frame times) and `docs/motion/<move>.csv`, a row per frame. The raw
# frames live in the system's temp folder and are deleted at the end unless KEEP=1.
set -euo pipefail

cd "$(dirname "$0")/.."
MOVES=("$@")
if [ ${#MOVES[@]} -eq 0 ]; then
  MOVES=(lightbox-open lightbox-close album-open album-back month-panel month-jump grid-chunk scroll-grid scroll-axis)
fi

# How long after the mark each move is worth watching: a surface arrives in 160 ms, a
# page of tiles fades in over a second, the month list settles under a typed value.
after() {
  case "$1" in
    grid-chunk) echo 3400 ;;
    month-panel) echo 2600 ;;
    scroll-grid | scroll-axis) echo 1600 ;;
    *) echo 1400 ;;
  esac
}

# The window of the move before can outlive its test by a second or two; a grab that
# finds it records a window closing (a blank frame) and nothing of the next move.
wait_gone() {
  while [ "$(/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -Command \
    "if ((Get-Process | Where-Object { \$_.MainWindowTitle -like 'SynPhoNeo motion*' }).Count -gt 0) { 1 } else { 0 }")" != "0" ]; do
    sleep 1
  done
}

GRAB=scripts/motion-grab/bin/Release/net10.0-windows/motion-grab.exe
if [ ! -x "$GRAB" ]; then
  echo "[motion] building the window grab"
  dotnet build scripts/motion-grab -c Release --nologo -v q >/dev/null
fi

TEMP_ROOT="${TEMP:-/tmp}/synphoneo-motion"
mkdir -p "$TEMP_ROOT" docs/motion
REPORT=docs/motion/recording.json
: > "$REPORT"

for move in "${MOVES[@]}"; do
  raw="$TEMP_ROOT/$move"
  log="$TEMP_ROOT/$move.log"
  rm -rf "$raw"
  wait_gone
  echo "[motion] $move: opening the app"
  nsh test test/motion-capture.test.tsx --target windows --foreground --filter "motion: $move" >"$log" 2>&1 &
  test_pid=$!
  sleep 1
  # A text field with the caret answers PrintWindow black once keys are typed into it,
  # so the typing move copies the screen; every other move asks the window to paint
  # itself, which cannot catch a torn frame mid-repaint. `album-back` copies the screen
  # too: the window painted black for the frame after the album is left under PrintWindow.
  # Every move lets the window paint itself (`PrintWindow`). The typing move cannot:
  # a caret in a text field turns its answer black (checked against the app's own
  # screenshot, which is white). It copies the screen instead, with the window put
  # topmost for the seconds of the take (`--front`, no resize).
  grab_mode=""
  if [ "$move" = "month-panel" ]; then grab_mode="--screen --front"; fi
  "$GRAB" --title "SynPhoNeo motion" --out "$raw" --fps 60 --seconds 18 --raise $grab_mode --wait 40 || true
  wait "$test_pid" || { echo "[motion] $move: the test failed, see $log"; tail -5 "$log"; continue; }
  at=$(grep -o '\[motion\] at=[0-9]*' "$log" | tail -1 | cut -d= -f2 || true)
  if [ -z "${at:-}" ]; then
    echo "[motion] $move: the test left no mark"
    continue
  fi
  python scripts/motion_frames.py --raw "$raw" --move "$move" --out docs/motion --at "$at" --after-ms "$(after "$move")" --report "$REPORT" || {
    echo "[motion] $move: no frames to render"
    continue
  }
  if [ "${KEEP:-0}" != "1" ]; then rm -rf "$raw"; fi
done

echo "[motion] wrote docs/motion; report at $REPORT"
