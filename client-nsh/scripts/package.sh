#!/usr/bin/env bash
# Packages SynPhoNeo for the system this script runs on, into client-nsh/dist/.
#
#   bash scripts/package.sh                    # the system this runs on
#   bash scripts/package.sh --target macos     # or windows, linux
#
# `--target` exists for CI: the release workflow gives each runner its matrix target, so
# the job runs this script as it is instead of a copy of it.
#
# One portable zip per run and nothing else: dist/ is emptied first, so an old package
# and `nsh package`'s Inno Setup script never stay behind. On every system the result is
# `dist/SynPhoNeo.zip` with one top-level item:
#
#   Windows  dist/SynPhoNeo/SynPhoNeo.exe + nsh/   double-click the exe
#   macOS    dist/SynPhoNeo.app                    open it (first launch: right-click → Open)
#   Linux    dist/SynPhoNeo/                       run the `SynPhoNeo` executable inside
#
# Windows needs the extra steps: `nsh package` copies the prebuilt runner without the DPI
# manifest or the icon of `icon.svg`, so both are written into the exe afterwards and the
# zip is rebuilt from the patched files. macOS and Linux need nothing after `nsh package`.
#
# Build on the system you ship to: the Linux runner is built for the machine it is built
# on, and macOS needs a Mac (`codesign`, `sips`) for macOS 14 or later.
set -euo pipefail
self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$self")/.."

command -v nsh >/dev/null 2>&1 || {
  echo "error: nsh is not on PATH; see https://nsh.dev" >&2
  exit 1
}

# The Windows runner is patched by the Python scripts in this folder. `python3` is a
# Microsoft Store stub on a stock Windows, so the first interpreter that really runs wins.
py() {
  if python3 -c "" >/dev/null 2>&1; then
    python3 "$@"
  elif python -c "" >/dev/null 2>&1; then
    python "$@"
  else
    echo "error: python 3 is needed for this step" >&2
    exit 1
  fi
}

os=auto
while [ $# -gt 0 ]; do
  case "$1" in
    --target) os="${2:?--target needs windows, macos or linux}"; shift 2 ;;
    --target=*) os="${1#*=}"; shift ;;
    -h|--help) sed -n '2,20p' "$self"; exit 0 ;;
    *) echo "error: unknown argument: $1" >&2; exit 1 ;;
  esac
done

if [ "$os" = auto ]; then
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) os=windows ;;
    Darwin) os=macos ;;
    Linux) os=linux ;;
    *)
      echo "error: this script packages on Windows, macOS and Linux only, not $(uname -s)" >&2
      exit 1
      ;;
  esac
fi

case "$os" in
  windows|macos|linux) ;;
  *) echo "error: --target must be windows, macos or linux, not $os" >&2; exit 1 ;;
esac

# The newest package only: no old folder, no old zip, no installer script.
rm -rf dist

case "$os" in
  windows)
    nsh package --target windows --out dist --icon icon.png --name SynPhoNeo
    # Portable zip only, no installer: `nsh package` writes the Inno Setup script and,
    # when Inno Setup is installed (the Windows CI runner has it), the installer too.
    rm -f dist/*.iss dist/*-setup.exe
    py scripts/embed-manifest.py dist/SynPhoNeo/SynPhoNeo.exe
    py scripts/embed-icon.py dist/SynPhoNeo/SynPhoNeo.exe
    # The runtime's own copy of the icon (`nsh/icon.ico`): the same multi-size .ico
    # `make-icon.py` builds from icon.svg, then the zip is rebuilt from the patched files.
    cp icon.ico dist/SynPhoNeo/nsh/icon.ico
    py scripts/zip-dist.py dist/SynPhoNeo dist/SynPhoNeo.zip
    package=dist/SynPhoNeo/SynPhoNeo.exe
    ;;
  macos)
    # `--sign -` keeps the ad hoc signature: Gatekeeper needs right-click → Open the first time.
    nsh package --target macos --sign - --out dist --name SynPhoNeo
    rm -f dist/*.iss
    # `ditto` keeps the bundle's modes, symlinks and extended attributes; plain `zip`
    # does not, and an unzipped `.app` can lose the executable bit.
    ditto -c -k --keepParent dist/SynPhoNeo.app dist/SynPhoNeo.zip
    package=dist/SynPhoNeo.app
    ;;
  linux)
    # Needs GTK 4.14 or later, Pango and WebKitGTK 6.0 where it runs.
    nsh package --target linux --out dist --name SynPhoNeo
    rm -f dist/*.iss
    if command -v zip >/dev/null 2>&1; then
      ( cd dist && zip -qry SynPhoNeo.zip SynPhoNeo )
    else
      # No zip on this machine: the same archive, with the executable's mode kept.
      py scripts/zip-dir.py dist/SynPhoNeo dist/SynPhoNeo.zip
    fi
    package=dist/SynPhoNeo/SynPhoNeo
    ;;
esac

[ -e "$package" ] || {
  echo "error: nsh package did not write $package" >&2
  exit 1
}
[ -e dist/SynPhoNeo.zip ] || {
  echo "error: no dist/SynPhoNeo.zip" >&2
  exit 1
}

leftover=$(ls dist/*-setup.exe dist/*.iss 2>/dev/null || true)
[ -z "$leftover" ] || {
  echo "error: an installer is still in dist/: $leftover" >&2
  exit 1
}

echo "→ $(pwd)/$package"
echo "→ $(pwd)/dist/SynPhoNeo.zip"
du -h dist/SynPhoNeo.zip 2>/dev/null || ls -lh dist/SynPhoNeo.zip
