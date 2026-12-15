"""Embed a DPI-aware application manifest into a packaged exe.

`nsh package` writes the prebuilt Windows runner as `<name>.exe` with an icon and no
application manifest, so Windows treats it as DPI-unaware. On a 200% screen the host
then reports the window and the screen in device pixels (1847x984 for a 923x492
window) while it draws at the display's scale: the app lays out twice the window and
the right half — a year axis included — hangs off the screen.

This adds the manifest the loader reads at process start: per-monitor v2 DPI
awareness, so the host sees points and the drawing scale and the layout agree.

    python scripts/embed-manifest.py dist/SynPhoNeo/SynPhoNeo.exe
"""
import ctypes
import ctypes.wintypes as wintypes
import json
import sys
from pathlib import Path

RT_MANIFEST = 24
MAKEINTRESOURCE = ctypes.c_void_p

MANIFEST = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity type="win32" name="SynPhoNeo" version="{version}" processorArchitecture="*"/>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">permonitorv2,permonitor</dpiAwareness>
    </windowsSettings>
  </application>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
</assembly>
"""


def four_place(version):
    """A Windows assembly version: four numbers, padded with zeros (0.1.1 -> 0.1.1.0)."""
    parts = [int(part) for part in str(version).split(".")]
    if not 1 <= len(parts) <= 4:
        raise ValueError("nsh.json version must have one to four numbers: {!r}".format(version))
    return ".".join(str(part) for part in parts + [0] * (4 - len(parts)))


def manifest_bytes():
    """The manifest, with the version read from `nsh.json` (four-place Windows form)."""
    meta = json.loads((Path(__file__).resolve().parent.parent / "nsh.json").read_text(encoding="utf-8"))
    return MANIFEST.replace("{version}", four_place(meta["version"])).encode("utf-8")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    exe = sys.argv[1]
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.BeginUpdateResourceW.restype = ctypes.c_void_p
    kernel32.BeginUpdateResourceW.argtypes = [ctypes.c_wchar_p, wintypes.BOOL]
    kernel32.UpdateResourceW.restype = wintypes.BOOL
    kernel32.UpdateResourceW.argtypes = [
        ctypes.c_void_p,
        MAKEINTRESOURCE,
        MAKEINTRESOURCE,
        wintypes.WORD,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    kernel32.EndUpdateResourceW.restype = wintypes.BOOL
    kernel32.EndUpdateResourceW.argtypes = [ctypes.c_void_p, wintypes.BOOL]

    start = kernel32.BeginUpdateResourceW(exe, False)
    if not start:
        raise ctypes.WinError(ctypes.get_last_error())
    manifest = manifest_bytes()
    buffer = ctypes.create_string_buffer(manifest, len(manifest))
    ok = kernel32.UpdateResourceW(start, MAKEINTRESOURCE(RT_MANIFEST), MAKEINTRESOURCE(1), 0, buffer, len(manifest))
    if not ok:
        kernel32.EndUpdateResourceW(start, True)
        raise ctypes.WinError(ctypes.get_last_error())
    if not kernel32.EndUpdateResourceW(start, False):
        raise ctypes.WinError(ctypes.get_last_error())
    print("exe manifest: per-monitor v2 into {}".format(exe))


if __name__ == "__main__":
    main()
