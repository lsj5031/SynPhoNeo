#!/usr/bin/env bash
# One move of the app, frame by frame, on the held clock.
#
#   scripts/visual-motion.sh lightbox-open
#   scripts/visual-motion.sh album-open
#   scripts/visual-motion.sh month-jump
#
# Writes docs/motion/<move>/frame-000.png ... (30 frames, 16 ms apart) and, when
# ffmpeg is on PATH, docs/motion/<move>.mp4 at 60 fps. Without ffmpeg it says the
# frames are there and makes no video.
set -euo pipefail
cd "$(dirname "$0")/.."

MOVE="${1:-lightbox-open}"
OUT="../docs/motion/$MOVE"
rm -rf "$OUT"
mkdir -p "$OUT"

nsh test test/.visual/motion.test.tsx --target windows --filter "motion: $MOVE"

COUNT=$(ls "$OUT"/frame-*.png 2>/dev/null | wc -l | tr -d ' ')
if [ "$COUNT" = "0" ]; then
  echo "[motion] no frames were written" >&2
  exit 1
fi
echo "[motion] $COUNT frames in docs/motion/$MOVE"

if command -v ffmpeg >/dev/null 2>&1; then
  ffmpeg -y -loglevel error -framerate 60 -i "$OUT/frame-%03d.png" \
    -c:v libx264 -pix_fmt yuv420p -movflags +faststart "../docs/motion/$MOVE.mp4"
  echo "[motion] video: docs/motion/$MOVE.mp4"
else
  echo "[motion] no ffmpeg on PATH: the frames are in docs/motion/$MOVE, no video was made"
fi
