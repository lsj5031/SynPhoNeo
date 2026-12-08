"""Zip `dist/SynPhoNeo/` the way `nsh package` does: the folder at the archive's root.

The package step writes the zip before the icon is embedded into the exe, so this rewrites
it afterwards, from the patched files.

    python scripts/zip-dist.py dist/SynPhoNeo dist/SynPhoNeo.zip
"""
import os
import sys
import zipfile

source, target = sys.argv[1], sys.argv[2]
root = os.path.basename(os.path.normpath(source))
if os.path.exists(target):
    os.unlink(target)
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
    for base, directories, files in os.walk(source):
        relative = os.path.relpath(base, source)
        inside = "" if relative == "." else relative.replace(os.sep, "/") + "/"
        archive.writestr(root + "/" + inside, b"")
        for name in sorted(files):
            path = os.path.join(base, name)
            archive.write(path, root + "/" + inside + name)
print("zip:", target, os.path.getsize(target), "B")
