"""The app icon: a six-blade aperture on deep indigo, computed then rasterized.

One geometry, two forms: `icon.svg` is written from the polygon points (so the
SVG *is* the source), the PNGs come from reading that SVG back and filling its
paths, and the ICO packs the same renders.
"""
import math
import os
import re
import struct
import zlib

from PIL import Image, ImageDraw

SIZE = 1024
BASE = (0x23, 0x27, 0x61)  # #232761
TOP = (0x7f, 0x84, 0xc4)  # the light band along the top edge
TOP_ALPHA = 0.55
TOP_FRACTION = 0.22
RADIUS = SIZE * 0.30  # the ring's outer radius: 60% of the canvas across
INNER = RADIUS * 0.50  # the hexagon hole
GAP_OUT = 0.8  # degrees: a hairline between blades at the rim
TWIST = 8.0  # degrees: the inner edge turns, which is what opens the slits
ARC_STEPS = 24  # points per 60° arc
SS = 4  # supersampling while rasterizing

HERE = os.path.dirname(os.path.abspath(__file__))


def point(radius, degrees):
    angle = math.radians(degrees)
    return (SIZE / 2 + radius * math.cos(angle), SIZE / 2 + radius * math.sin(angle))


def blades():
    """Six identical leaves, one per 60° of the circle, from the same formula.

    Outer rim: an arc on `RADIUS`. Inner edge: a straight chord at `INNER`,
    turned by `TWIST` so each slit is a wedge that opens inwards — the iris.
    """
    out = []
    for k in range(6):
        start = k * 60.0
        end = start + 60.0
        pts = []
        for step in range(ARC_STEPS + 1):
            a = start + GAP_OUT + (end - start - 2 * GAP_OUT) * step / ARC_STEPS
            pts.append(point(RADIUS, a))
        pts.append(point(INNER, end + TWIST))
        pts.append(point(INNER, start + TWIST))
        out.append(pts)
    return out


def path_d(pts):
    head = "M {:.2f} {:.2f}".format(*pts[0])
    return head + "".join(" L {:.2f} {:.2f}".format(*p) for p in pts[1:]) + " Z"


def svg_text():
    paths = "\n".join(
        '    <path d="{}" fill="#ffffff"/>'.format(path_d(pts)) for pts in blades()
    )
    return """<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">
  <defs>
    <linearGradient id="top" x1="0" y1="0" x2="0" y2="{fraction}" gradientUnits="objectBoundingBox">
      <stop offset="0" stop-color="#{top}" stop-opacity="{alpha}"/>
      <stop offset="1" stop-color="#{top}" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="{size}" height="{size}" fill="#{base}"/>
  <rect width="{size}" height="{size}" fill="url(#top)"/>
{paths}
</svg>
""".format(
        size=SIZE,
        fraction=TOP_FRACTION,
        top="{:02x}{:02x}{:02x}".format(*TOP),
        alpha=TOP_ALPHA,
        base="{:02x}{:02x}{:02x}".format(*BASE),
        paths=paths,
    )


def read_svg(path):
    """The SVG back: its fill rects and its paths, so the renders follow the file."""
    text = open(path, encoding="utf8").read()
    base = re.search(r'<rect width="\d+" height="\d+" fill="#([0-9a-f]{6})"', text).group(1)
    polys = []
    for d in re.findall(r'<path d="([^"]+)"', text):
        nums = [float(v) for v in re.findall(r"-?\d+\.\d+", d)]
        polys.append(list(zip(nums[0::2], nums[1::2])))
    return tuple(int(base[i : i + 2], 16) for i in (0, 2, 4)), polys


def background(size):
    """The indigo, with the light band fading in from the top edge."""
    img = Image.new("RGB", (size, size), BASE)
    draw = ImageDraw.Draw(img)
    band = int(size * TOP_FRACTION)
    for y in range(band):
        t = 1 - y / max(1, band - 1)
        weight = TOP_ALPHA * t * t
        colour = tuple(round(BASE[i] + (TOP[i] - BASE[i]) * weight) for i in range(3))
        draw.line([(0, y), (size, y)], fill=colour)
    return img


def render(polys, size):
    big = size * SS
    img = background(big)
    draw = ImageDraw.Draw(img)
    scale = big / SIZE
    for pts in polys:
        draw.polygon([(x * scale, y * scale) for x, y in pts], fill=(255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)


def write_ico(images, path, sizes):
    """An ICO with PNG payloads: Windows Vista and later read those."""
    entries = []
    payloads = []
    offset = 6 + 16 * len(sizes)
    for size in sizes:
        blob = os.path.join(HERE, "_ico_{}.png".format(size))
        images[size].save(blob, format="PNG", optimize=True)
        data = open(blob, "rb").read()
        os.unlink(blob)
        entries.append((size, len(data), offset))
        payloads.append(data)
        offset += len(data)
    out = bytearray(struct.pack("<HHH", 0, 1, len(sizes)))
    for size, length, start in entries:
        out += struct.pack("<BBBBHHII", size if size < 256 else 0, size if size < 256 else 0, 0, 0, 1, 32, length, start)
    for data in payloads:
        out += data
    open(path, "wb").write(out)


def main():
    root = os.path.dirname(HERE)  # scripts/ -> client-nsh/
    svg_path = os.path.join(root, "icon.svg")
    open(svg_path, "w", encoding="utf8").write(svg_text())
    base, polys = read_svg(svg_path)
    assert base == BASE, base

    sizes = [1024, 512, 256, 128, 64, 48, 32, 16]
    images = {}
    icons_dir = os.path.join(root, "icons")
    os.makedirs(icons_dir, exist_ok=True)
    for size in sizes:
        images[size] = render(polys, size)
        images[size].save(os.path.join(icons_dir, "icon-{}.png".format(size)), format="PNG", optimize=True)
    # The master `icon.png` (what `nsh package --icon` takes) is the 1024 one.
    images[1024].save(os.path.join(root, "icon.png"), format="PNG", optimize=True)
    write_ico(images, os.path.join(root, "icon.ico"), [16, 32, 48, 256])

    shots = os.path.join(root, "docs", "screenshots")
    os.makedirs(shots, exist_ok=True)
    images[64].save(os.path.join(shots, "icon.png"), format="PNG", optimize=True)

    print("svg", os.path.getsize(svg_path), "B")
    print("png sizes", sizes)
    print("ico", os.path.getsize(os.path.join(root, "icon.ico")), "B")


if __name__ == "__main__":
    main()
