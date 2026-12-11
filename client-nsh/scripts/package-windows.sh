#!/usr/bin/env bash
# Builds the double-clickable Windows app into client-nsh/dist/.
#
# `nsh build` only compiles the bundle to QuickJS bytecode; the standalone app is
# `nsh package`, which puts the prebuilt runtime beside the bundle as <name>.exe
# (no Rust, no NSH on the target machine). `nsh package --icon` takes one PNG and
# resamples it to what it embeds, so the exe's icon group is rewritten afterwards
# from icon.svg's own renders, and the zip is rebuilt over the patched exe.
set -euo pipefail
cd "$(dirname "$0")/.."

nsh package --target windows --out dist --icon icon.png --name SynPhoNeo
# This project ships a portable zip only: no installer is ever built, so the
# Inno Setup script nsh package writes beside the app is not left in the tree.
rm -f dist/SynPhoNeo.iss
python scripts/embed-manifest.py dist/SynPhoNeo/SynPhoNeo.exe
python scripts/embed-icon.py dist/SynPhoNeo/SynPhoNeo.exe
python scripts/zip-dist.py dist/SynPhoNeo dist/SynPhoNeo.zip

echo "→ $(pwd)/dist/SynPhoNeo/SynPhoNeo.exe"
du -sh dist/SynPhoNeo dist/SynPhoNeo.zip 2>/dev/null || true
