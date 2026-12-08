#!/usr/bin/env bash
# Acceptance pipeline: type check, the whole test suite, and the JUnit report CI
# reads. Any step failing exits non-zero.
#
#   scripts/accept.sh                 # check + tests + junit  (headless, ~10 s)
#   ACCEPT_SHOTS=1 scripts/accept.sh  # also drive the real Windows window and
#                                     # re-take docs/screenshots/*.png
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p out

echo "[1/3] nsh check"
nsh check .

echo "[2/3] nsh test"
nsh test .

echo "[3/3] nsh test --junit out/junit.xml"
nsh test . --junit out/junit.xml

if [ "${ACCEPT_SHOTS:-0}" = "1" ]; then
  echo "[shots] nsh test test/shots.test.tsx --target windows"
  nsh test test/shots.test.tsx --target windows
fi

echo "ok: out/junit.xml written"
