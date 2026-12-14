"""Zip a packaged app folder, keeping every file's mode.

`nsh package --target linux` writes `dist/SynPhoNeo/` with the executable `SynPhoNeo` in
it. An archive made without the mode bits leaves that file un-runnable after unzip, so
this stores `st_mode` for each file. The folder sits at the archive's root, as on Windows.

    python scripts/zip-dir.py dist/SynPhoNeo dist/SynPhoNeo.zip
"""
import os
import sys
import zipfile

source, target = sys.argv[1], sys.argv[2]
root = os.path.basename(os.path.normpath(source))
if os.path.exists(target):
    os.unlink(target)

DIRECTORY = (0o40755 << 16) | 0x10

with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
    for base, directories, files in os.walk(source):
        relative = os.path.relpath(base, source)
        inside = "" if relative == "." else relative.replace(os.sep, "/") + "/"
        entry = zipfile.ZipInfo(root + "/" + inside)
        entry.external_attr = DIRECTORY
        archive.writestr(entry, b"")
        for name in sorted(files):
            path = os.path.join(base, name)
            with open(path, "rb") as handle:
                data = handle.read()
            info = zipfile.ZipInfo(root + "/" + inside + name)
            info.external_attr = (os.stat(path).st_mode & 0xFFFF) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, data)

print("zip:", target, os.path.getsize(target), "B")
