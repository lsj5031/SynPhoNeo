"""Write the app icon into a packaged exe as its icon resource, at every size Windows uses.

`nsh package --icon` takes one PNG and embeds a single resample of it, so the taskbar and
the small views get whatever Windows makes of that one image. This replaces the exe's icon
group with the sizes rendered here from `icon.svg` — the 16, 24, 32 and 48 the shell picks, the
64 the window's own icon is, and the 128 and 256 for large views — so every place the app
shows an icon shows the drawing rather than a resample of it.

    python scripts/embed-icon.py dist/SynPhoNeo/SynPhoNeo.exe
"""
import ctypes
import ctypes.wintypes as wintypes
import importlib.util
import os
import shutil
import struct
import sys
import tempfile

RT_ICON = 3
RT_GROUP_ICON = 14
MAKEINTRESOURCE = ctypes.c_void_p

# What the shell asks for: the small and large list views, the window, and the big views.
SIZES = [16, 24, 32, 48, 64, 128, 256]

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

spec = importlib.util.spec_from_file_location("make_icon", os.path.join(HERE, "make-icon.py"))
make_icon = importlib.util.module_from_spec(spec)
spec.loader.exec_module(make_icon)


def icon_language(kernel32, exe):
    """The language the exe's own icon group uses, so the new sizes replace it, not join it.

    Read from a copy: a mapped image cannot be rewritten, and loading the exe itself would
    hold it open for `EndUpdateResource`.
    """
    probe = os.path.join(tempfile.mkdtemp(prefix="nsh-icon-"), os.path.basename(exe))
    shutil.copy2(exe, probe)
    found = []
    try:
        kernel32.LoadLibraryExW.restype = ctypes.c_void_p
        kernel32.LoadLibraryExW.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, wintypes.DWORD]
        kernel32.FreeLibrary.argtypes = [ctypes.c_void_p]
        module = kernel32.LoadLibraryExW(probe, None, 0x00000020)  # LOAD_LIBRARY_AS_IMAGE_RESOURCE
        if module:

            @ctypes.WINFUNCTYPE(
                wintypes.BOOL, ctypes.c_void_p, MAKEINTRESOURCE, MAKEINTRESOURCE, wintypes.WORD, ctypes.c_void_p
            )
            def on_language(hmodule, kind, name, language, lparam):
                found.append(language)
                return 1

            kernel32.EnumResourceLanguagesW.argtypes = [
                ctypes.c_void_p,
                MAKEINTRESOURCE,
                MAKEINTRESOURCE,
                ctypes.c_void_p,
                ctypes.c_void_p,
            ]
            kernel32.EnumResourceLanguagesW(
                module, MAKEINTRESOURCE(RT_GROUP_ICON), MAKEINTRESOURCE(1), on_language, None
            )
            kernel32.FreeLibrary(ctypes.c_void_p(module))
    finally:
        shutil.rmtree(os.path.dirname(probe), ignore_errors=True)
    return found[0] if found else 0


def payloads():
    """Each size's icon data: a DIB under 256, a PNG at 256, as the format wants."""
    width, height, shapes = make_icon.read_svg(os.path.join(ROOT, "icon.svg"))
    out = []
    for size in SIZES:
        image = make_icon.render(width, height, shapes, size)
        if size >= 256:
            blob = os.path.join(tempfile.mkdtemp(prefix="nsh-icon-png-"), "{}.png".format(size))
            image.save(blob, format="PNG", optimize=True)
            out.append((size, open(blob, "rb").read()))
            shutil.rmtree(os.path.dirname(blob), ignore_errors=True)
        else:
            out.append((size, make_icon.dib(image)))
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    exe = os.path.abspath(sys.argv[1])
    if not os.path.exists(exe):
        sys.exit("no exe at {}".format(exe))
    entries = payloads()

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

    language = icon_language(kernel32, exe)
    handle = kernel32.BeginUpdateResourceW(exe, False)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())

    def put(kind, name, payload):
        buffer = ctypes.create_string_buffer(payload, len(payload))
        if not kernel32.UpdateResourceW(
            handle, MAKEINTRESOURCE(kind), MAKEINTRESOURCE(name), language, buffer, len(payload)
        ):
            raise ctypes.WinError(ctypes.get_last_error())

    try:
        for index, (_, payload) in enumerate(entries, start=1):
            put(RT_ICON, index, payload)
        group = bytearray(struct.pack("<HHH", 0, 1, len(entries)))
        for index, (size, payload) in enumerate(entries, start=1):
            value = 0 if size >= 256 else size
            group += struct.pack("<BBBBHHIH", value, value, 0, 0, 1, 32, len(payload), index)
        put(RT_GROUP_ICON, 1, bytes(group))
    except BaseException:
        kernel32.EndUpdateResourceW(handle, True)  # discard
        raise
    if not kernel32.EndUpdateResourceW(handle, False):
        raise ctypes.WinError(ctypes.get_last_error())
    print("exe icon: {} sizes into {} (language {})".format(SIZES, os.path.basename(exe), language))


if __name__ == "__main__":
    main()
