#!/usr/bin/env bash
# Builds the double-clickable Windows app into client-nsh/dist/.
#
# `nsh build` only compiles the bundle to QuickJS bytecode; the standalone app is
# `nsh package`, which puts the prebuilt runtime beside the bundle as <name>.exe
# (no Rust, no NSH on the target machine). The icon is embedded from icon.png.
set -euo pipefail
cd "$(dirname "$0")/.."

nsh package --target windows --out dist --icon icon.png --name SynPhoNeo

echo "→ $(pwd)/dist/SynPhoNeo/SynPhoNeo.exe"
du -sh dist/SynPhoNeo dist/SynPhoNeo.zip 2>/dev/null || true
