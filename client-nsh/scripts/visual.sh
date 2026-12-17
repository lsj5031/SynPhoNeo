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
# The first-run flows (07-12, 43, 44) need no NAS. For each one the script starts a
# fresh development window with an empty data directory (`APPDATA` and
# `LOCALAPPDATA` under the temp folder) and no config beside the sources, so the
# setup form comes first and the account list is the one a first run has. Flows 45
# and 46 start a fresh window with a config already on disk: a remembered account
# list, or a file the app cannot parse. Nothing is handed to a component, so a
# picture cannot show a state the app would not reach.
#
# The fixture-NAS flows (22 and 47-77) start a local stand-in for DSM
# (`test/.visual/mock_dsm.py`) on a loopback port and point a fresh window's config
# at it. The app is still the real app in a real window; the stand-in supplies the
# states the real library does not have (OTP, a bad password, an empty library, a
# shared album, a fault on one endpoint, ...). Flow 76 is two-phase: a normal window
# first fills the temporary data directory with view, offline snapshot and
# thumbnails, then the same directory starts again with every request dropped.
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
  28-help 29-settings 30-toast-undo
  32-density-small 33-density-medium 34-density-large 35-month-error
  36-toolbar-focus 37-path-search 38-album-sort-menu 39-lightbox-zoom
  31-switch-account
  41-switch-plaintext 42-switch-error
  43-setup-focus 44-login-remember-off 45-login-picker 46-startup-error
  47-login-busy 48-login-bad-password 49-login-ip-blocked 50-login-otp
  51-auth-disabled 52-auth-no-photos 53-relogin-banner 54-relogin-form
  55-library-empty 56-timeline-loading 57-filter-zero 58-offline-banner
  59-folder-error 60-folder-empty 61-folder-loading 62-albums-empty
  63-albums-error 64-album-empty 65-album-error 66-album-passphrase
  67-album-passphrase-wrong 68-facets-error 69-facets-more
  70-albums-loading 71-album-loading 72-lightbox-loading 73-lightbox-error
  75-toast-cache 76-offline-start 77-filter-fail 78-dark-timeline
)
if [ $# -gt 0 ]; then FLOWS=("$@"); fi

OUT=../docs/screenshots
PORT=8790
LOGIN_PORT=8791
MOCK_PORT=8795
TEMP_ROOT="${TEMP:-/tmp}/synphoneo-visual"
FIRST_RUN="$TEMP_ROOT/first-run"
STASH="$TEMP_ROOT/legacy"
# The real window remembers its last place, density and scroll in view.json. The
# harness starts from the app's fresh default every time and puts the file back.
REAL_VIEW="$APPDATA/io.github.lsj5031.synphoneo/view.json"
SAVED_VIEW="$STASH/view.json.saved"
VIEW_STASHED=0
rm -rf "$TEMP_ROOT"
mkdir -p "$TEMP_ROOT/backup"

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
# none, so they wait in the temp folder while a fresh window is up.
stash_legacy() {
  mkdir -p "$STASH"
  if [ -f nas.config.json ]; then mv nas.config.json "$STASH/client.json"; fi
  if [ -f ../nas.config.json ]; then mv ../nas.config.json "$STASH/repo.json"; fi
}

restore_legacy() {
  if [ -f "$STASH/client.json" ]; then mv "$STASH/client.json" nas.config.json; fi
  if [ -f "$STASH/repo.json" ]; then mv "$STASH/repo.json" ../nas.config.json; fi
}

stash_view() {
  mkdir -p "$STASH"
  if [ "$VIEW_STASHED" = "0" ] && [ -f "$REAL_VIEW" ]; then
    cp "$REAL_VIEW" "$SAVED_VIEW"
  fi
  rm -f "$REAL_VIEW"
  VIEW_STASHED=1
}

restore_view() {
  if [ "$VIEW_STASHED" = "1" ]; then
    if [ -f "$SAVED_VIEW" ]; then cp "$SAVED_VIEW" "$REAL_VIEW"; else rm -f "$REAL_VIEW"; fi
  fi
}

is_login_flow() {
  case "$1" in
    07-login|08-setup|09-setup-error|10-login-default|11-login-error|12-login-plaintext|43-setup-focus|44-login-remember-off) return 0 ;;
  esac
  return 1
}

# The flows whose window starts with a config already on disk (a remembered
# account list, or a file the app cannot parse).
is_seeded_flow() {
  case "$1" in
    45-login-picker|46-startup-error) return 0 ;;
  esac
  return 1
}

# The fixture-NAS scenario each such flow runs against.
mock_scenario() {
  case "$1" in
    22-filter-tags|41-switch-plaintext|57-filter-zero|60-folder-empty|66-album-passphrase|67-album-passphrase-wrong) echo normal ;;
    42-switch-error) echo reject-next-login ;;
    47-login-busy) echo slow-login ;;
    48-login-bad-password) echo bad-password ;;
    49-login-ip-blocked) echo ip-blocked ;;
    50-login-otp) echo otp ;;
    51-auth-disabled) echo disabled ;;
    52-auth-no-photos) echo no-photos ;;
    53-relogin-banner|54-relogin-form) echo expired ;;
    55-library-empty) echo empty-library ;;
    56-timeline-loading) echo timeline-slow ;;
    58-offline-banner) echo offline-after-load ;;
    59-folder-error) echo folder-error ;;
    61-folder-loading) echo folder-slow ;;
    62-albums-empty) echo album-empty ;;
    63-albums-error) echo album-error ;;
    64-album-empty) echo album-zero ;;
    65-album-error) echo album-open-error ;;
    68-facets-error) echo facets-error ;;
    69-facets-more) echo facets-more ;;
    70-albums-loading) echo album-list-slow ;;
    71-album-loading) echo album-slow ;;
    72-lightbox-loading) echo image-slow ;;
    73-lightbox-error) echo image-fail ;;
    75-toast-cache|78-dark-timeline) echo normal ;;
    76-offline-start) echo offline-start ;;
    77-filter-fail) echo filter-fail ;;
    *) return 1 ;;
  esac
}

is_mock_flow() {
  case "$1" in
    22-filter-tags|41-*|42-*|47-*|48-*|49-*|50-*|51-*|52-*|53-*|54-*|55-*|56-*|57-*|58-*|59-*|60-*|61-*|62-*|63-*|64-*|65-*|66-*|67-*|68-*|69-*|70-*|71-*|72-*|73-*|75-*|76-*|77-*|78-*) return 0 ;;
  esac
  return 1
}

START=$(date +%s)
RUN_PID=""
LOGIN_PID=""
MOCK_PID=""
RUN_APPDATA=""
RUN_LOCALAPPDATA=""

stop_library() {
  if [ -n "$RUN_PID" ]; then
    # The window is a child of `nsh run`: kill the tree, then wait for the port
    # before the next flow starts, so no attach can reach the old window.
    taskkill //PID "$RUN_PID" //T //F >/dev/null 2>&1 || kill "$RUN_PID" 2>/dev/null || true
    RUN_PID=""
    for _ in $(seq 1 40); do
      if ! netstat -ano 2>/dev/null | grep -q ":$PORT .*LISTENING"; then break; fi
      sleep 0.25
    done
  fi
}

stop_login() {
  if [ -n "$LOGIN_PID" ]; then kill "$LOGIN_PID" 2>/dev/null || true; LOGIN_PID=""; fi
  restore_legacy
}

stop_mock() {
  if [ -n "$MOCK_PID" ]; then kill "$MOCK_PID" 2>/dev/null || true; MOCK_PID=""; fi
}

finish() {
  stop_library
  stop_login
  stop_mock
  restore_view
  rm -rf "$FIRST_RUN"
}
trap finish EXIT

start_library() {
  if [ -n "$RUN_PID" ]; then return 0; fi
  stash_view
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

wait_window() {
  local log="$1" label="$2"
  for _ in $(seq 1 180); do
    if grep -q "connected" "$log" 2>/dev/null; then return 0; fi
    if ! kill -0 "$LOGIN_PID" 2>/dev/null; then
      echo "[visual] the $label window did not start; see $log" >&2
      exit 1
    fi
    sleep 1
  done
  echo "[visual] the $label window did not connect; see $log" >&2
  exit 1
}

start_login() {
  stop_library
  stop_login
  stop_mock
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
  wait_window "$LOGIN_LOG" "first-run"
}

# A fresh window whose data directory already holds a config file: the saved
# account list (45) or a file that does not parse (46).
start_seeded() {
  stop_library
  stop_login
  stop_mock
  rm -rf "$FIRST_RUN"
  DATA="$FIRST_RUN/appdata/io.github.lsj5031.synphoneo"
  mkdir -p "$DATA" "$FIRST_RUN/local"
  if [ "$1" = "45-login-picker" ]; then
    cat >"$DATA/nas.config.json" <<'JSON'
{
  "url": "https://192.168.1.10:5001",
  "account": "home",
  "recentAccounts": [
    { "url": "https://192.168.1.10:5001", "account": "home" },
    { "url": "https://192.168.1.20:5001", "account": "family" }
  ]
}
JSON
  else
    printf '{ not json' >"$DATA/nas.config.json"
  fi
  RUN_APPDATA="$(winpath "$FIRST_RUN/appdata")"
  RUN_LOCALAPPDATA="$(winpath "$FIRST_RUN/local")"
  stash_legacy
  LOGIN_LOG="$TEMP_ROOT/login.log"
  echo "[visual] starting a window with a saved config ($1)"
  APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
    nsh run --target windows --port "$LOGIN_PORT" >"$LOGIN_LOG" 2>&1 &
  LOGIN_PID=$!
  wait_window "$LOGIN_LOG" "seeded"
}

# A fresh window pointed at the local fixture NAS; the config names its http
# origin and has already accepted plaintext for that loopback host. Pass `keep` as
# the second argument to start again on the same data directory (flow 76).
start_mock() {
  stop_library
  stop_login
  stop_mock
  if [ "${2:-}" != "keep" ]; then rm -rf "$FIRST_RUN"; fi
  DATA="$FIRST_RUN/appdata/io.github.lsj5031.synphoneo"
  mkdir -p "$DATA" "$FIRST_RUN/local"
  if [ ! -f "$DATA/nas.config.json" ]; then
    cat >"$DATA/nas.config.json" <<JSON
{
  "url": "http://127.0.0.1:$MOCK_PORT",
  "account": "home",
  "plaintextHosts": ["127.0.0.1:$MOCK_PORT"]
}
JSON
  fi
  RUN_APPDATA="$(winpath "$FIRST_RUN/appdata")"
  RUN_LOCALAPPDATA="$(winpath "$FIRST_RUN/local")"
  stash_legacy
  MOCK_LOG="$TEMP_ROOT/mock.log"
  echo "[visual] starting the fixture NAS ($1)"
  python test/.visual/mock_dsm.py --port "$MOCK_PORT" --scenario "$1" >"$MOCK_LOG" 2>&1 &
  MOCK_PID=$!
  for _ in $(seq 1 40); do
    if grep -q "mock DSM" "$MOCK_LOG" 2>/dev/null; then break; fi
    sleep 0.25
  done
  LOGIN_LOG="$TEMP_ROOT/login.log"
  echo "[visual] starting a fresh window on the fixture NAS"
  APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
    nsh run --target windows --port "$LOGIN_PORT" >"$LOGIN_LOG" 2>&1 &
  LOGIN_PID=$!
  wait_window "$LOGIN_LOG" "fixture"
}

for flow in "${FLOWS[@]}"; do
  echo "[visual] $flow"
  ok=1
  # Keep this flow's previous pictures only: a failure restores its own pair,
  # never the pictures of the flows that already passed.
  rm -f "$TEMP_ROOT/backup"/*.png
  for file in "$OUT/$flow.png" "$OUT/$flow-narrow.png"; do
    if [ -f "$file" ]; then cp "$file" "$TEMP_ROOT/backup/"; fi
  done
  if is_login_flow "$flow"; then
    start_login
    # The same profile as the window: the attach token lives in its dev-session file.
    APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
      nsh test "test/.visual/$flow.test.tsx" --attach="$LOGIN_PORT" || ok=0
    stop_login
  elif is_seeded_flow "$flow"; then
    start_seeded "$flow"
    APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
      nsh test "test/.visual/$flow.test.tsx" --attach="$LOGIN_PORT" || ok=0
    stop_login
  elif [ "$flow" = "76-offline-start" ]; then
    # First fill the temporary data directory on the normal fixture NAS, then start
    # the same profile with every request dropped: a real cold start offline.
    start_mock normal
    APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
      nsh test "test/.visual/76-offline-start-seed.test.tsx" --attach="$LOGIN_PORT" || ok=0
    stop_mock
    stop_login
    if [ "$ok" = "1" ]; then
      start_mock offline-start keep
      APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
        nsh test "test/.visual/$flow.test.tsx" --attach="$LOGIN_PORT" || ok=0
    fi
    stop_mock
    stop_login
  elif is_mock_flow "$flow"; then
    scenario="$(mock_scenario "$flow")"
    start_mock "$scenario"
    APPDATA="$RUN_APPDATA" LOCALAPPDATA="$RUN_LOCALAPPDATA" \
      nsh test "test/.visual/$flow.test.tsx" --attach="$LOGIN_PORT" || ok=0
    stop_mock
    stop_login
  else
    start_library
    # Pinned: another app's development session on this machine would otherwise
    # be the one that connected last, and the steps would drive that window.
    nsh test "test/.visual/$flow.test.tsx" --attach="$PORT" || ok=0
    # Every real-library flow gets a fresh window and a fresh attach: leftover
    # focus, scroll or an attached session cannot carry into the next picture.
    stop_library
  fi
  if [ "$ok" = "0" ]; then
    restore
    echo "[visual] $flow failed; the previous pictures are back in $OUT" >&2
    exit 1
  fi
done

echo "[visual] $(( $(date +%s) - START )) s for ${#FLOWS[@]} flows"
