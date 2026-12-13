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
# Portable zip only, no installer: drop the Inno Setup script nsh package writes here.
find dist -maxdepth 1 -type f -iname '*.iss' -exec rm -f {} + 2>/dev/null || true
python scripts/embed-manifest.py dist/SynPhoNeo/SynPhoNeo.exe
python scripts/embed-icon.py dist/SynPhoNeo/SynPhoNeo.exe
python scripts/zip-dist.py dist/SynPhoNeo dist/SynPhoNeo.zip

echo "→ $(pwd)/dist/SynPhoNeo/SynPhoNeo.exe"
du -sh dist/SynPhoNeo dist/SynPhoNeo.zip 2>/dev/null || true
