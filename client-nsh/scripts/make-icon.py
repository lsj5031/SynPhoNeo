"""Render the app icon at every size from `icon.svg`, and pack the `.ico`.

`icon.svg` is the source: this script reads its rectangles, rounded corners and
linear gradient and fills them, rather than drawing a picture of its own. It writes

  icons/icon-{1024,512,256,128,64,48,32,16}.png   the sizes Windows asks for
  icon.png                                       what `nsh package --icon` takes
  icon.ico                                       the 16/32/48/256 an exe carries
  docs/screenshots/icon-new-256.png, -64.png     the previews the README links

Editing the icon means editing the SVG; running this again brings every size with it.

    python scripts/make-icon.py
"""
import os
import re
import struct
import sys
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw

SVG_NS = "{http://www.w3.org/2000/svg}"
SIZES = [1024, 512, 256, 128, 64, 48, 32, 16]
ICO_SIZES = [16, 32, 48, 256]

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)  # scripts/ -> client-nsh/


def colour(text):
    """`#14505f` as PIL's RGB triple."""
    value = text.strip().lstrip("#")
    if len(value) == 3:
        value = "".join(c * 2 for c in value)
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def number(node, name, default=0.0):
    value = node.get(name)
    return default if value is None else float(value)


class Gradient:
    """A `linearGradient` of two stops or more, drawn in sRGB like a browser does."""

    def __init__(self, node):
        self.x1 = float(node.get("x1", 0))
        self.y1 = float(node.get("y1", 0))
        self.x2 = float(node.get("x2", 1))
        self.y2 = float(node.get("y2", 0))
        self.stops = []
        for stop in node.iter(SVG_NS + "stop"):
            offset = stop.get("offset", "0")
            self.stops.append((float(offset.rstrip("%")) / (100 if offset.endswith("%") else 1), colour(stop.get("stop-color", "#000000"))))
        self.stops.sort()

    def stops_at(self, t):
        if t <= self.stops[0][0]:
            return self.stops[0][1]
        for (offset_a, colour_a), (offset_b, colour_b) in zip(self.stops, self.stops[1:]):
            if t <= offset_b:
                span = offset_b - offset_a
                k = 0 if span <= 0 else (t - offset_a) / span
                return tuple(round(colour_a[i] + (colour_b[i] - colour_a[i]) * k) for i in range(3))
        return self.stops[-1][1]


def read_svg(path):
    """The SVG's viewport and its elements, in document order, as this icon uses them."""
    root = ET.parse(path).getroot()
    width = int(float(root.get("width", 0)) or 0)
    height = int(float(root.get("height", 0)) or 0)
    view = root.get("viewBox")
    if view:
        _, _, width, height = (float(v) for v in re.split(r"[ ,]+", view.strip()))
    width, height = int(width), int(height)
    gradients = {}
    for node in root.iter(SVG_NS + "linearGradient"):
        gradients[node.get("id")] = Gradient(node)
    shapes = []

    def walk(node, inherited):
        fill = node.get("fill", inherited)
        for child in node:
            tag = child.tag.replace(SVG_NS, "")
            if tag == "g":
                walk(child, fill)
            elif tag == "rect":
                paint = child.get("fill", fill if fill != "none" else None)
                if paint is None:
                    continue
                shape = {
                    "x": number(child, "x"),
                    "y": number(child, "y"),
                    "w": number(child, "width"),
                    "h": number(child, "height"),
                    "rx": number(child, "rx", number(child, "ry")),
                }
                if paint.startswith("url("):
                    shape["gradient"] = gradients[paint[5:-1].lstrip("#")]
                else:
                    shape["fill"] = colour(paint)
                shapes.append(shape)

    walk(root, None)
    return width, height, shapes


def gradient_field(gradient, width, height):
    """The gradient filled in at `width` x `height`: computed small, resized up."""
    step = 256
    small = Image.new("RGB", (step, step))
    pixels = small.load()
    ax, ay = gradient.x1, gradient.y1
    bx, by = gradient.x2, gradient.y2
    dx, dy = bx - ax, by - ay
    span = dx * dx + dy * dy or 1.0
    for py in range(step):
        y = (py + 0.5) / step
        for px in range(step):
            x = (px + 0.5) / step
            t = ((x - ax) * dx + (y - ay) * dy) / span
            pixels[px, py] = gradient.stops_at(min(1.0, max(0.0, t)))
    return small.resize((max(1, width), max(1, height)), Image.BILINEAR)


def render(width, height, shapes, target):
    """The icon at `target` pixels square: drawn large, then averaged down.

    Averaging (BOX) rather than a smoother filter: at 16 pixels the strip is 12 across,
    and a filter with negative lobes rings around edges that sharp, greying the plate.
    """
    scale = 8 if target <= 128 else 4 if target <= 512 else 2
    size = target * scale
    unit = size / width
    image = Image.new("RGB", (size, size), (255, 255, 255))
    draw = ImageDraw.Draw(image)
    for shape in shapes:
        x = shape["x"] * unit
        y = shape["y"] * unit
        w = shape["w"] * unit
        h = shape["h"] * unit
        box = [round(x), round(y), round(x + w) - 1, round(y + h) - 1]
        if "gradient" in shape:
            image.paste(gradient_field(shape["gradient"], box[2] - box[0] + 1, box[3] - box[1] + 1), (box[0], box[1]))
            continue
        radius = shape["rx"] * unit
        if radius > 0:
            draw.rounded_rectangle(box, radius=radius, fill=shape["fill"])
        else:
            draw.rectangle(box, fill=shape["fill"])
    return image.resize((target, target), Image.BOX)


def dib(image):
    """The image as a 32bpp DIB an icon entry can hold: BGRA rows bottom-up, plus the mask.

    A DIB entry rather than a PNG one for the small sizes: Windows reads a PNG entry for
    the 256 one, but LoadImage and the shell's own icon reader take a DIB for 16 to 48.
    """
    width, height = image.size
    pixels = image.convert("RGBA").load()
    rows = []
    for y in range(height - 1, -1, -1):
        row = bytearray()
        for x in range(width):
            r, g, b, a = pixels[x, y]
            row += bytes((b, g, r, a))
        rows.append(bytes(row))
    body = b"".join(rows)
    mask = bytes(((width + 31) // 32) * 4 * height)
    header = struct.pack("<IiiHHIIiiII", 40, width, height * 2, 1, 32, 0, len(body) + len(mask), 0, 0, 0, 0)
    return header + body + mask


def write_ico(images, path, sizes):
    """An ICO: a DIB entry per size but the 256 one, which is a PNG entry."""
    entries = []
    payloads = []
    offset = 6 + 16 * len(sizes)
    for size in sizes:
        if size >= 256:
            blob = os.path.join(ROOT, "icons", "._ico-{}.png".format(size))
            images[size].save(blob, format="PNG", optimize=True)
            data = open(blob, "rb").read()
            os.unlink(blob)
        else:
            data = dib(images[size])
        entries.append((size, len(data), offset))
        payloads.append(data)
        offset += len(data)
    out = bytearray(struct.pack("<HHH", 0, 1, len(sizes)))
    for size, length, start in entries:
        value = size if size < 256 else 0
        out += struct.pack("<BBBBHHII", value, value, 0, 0, 1, 32, length, start)
    for data in payloads:
        out += data
    open(path, "wb").write(bytes(out))


def main():
    svg = os.path.join(ROOT, "icon.svg")
    width, height, shapes = read_svg(svg)
    if not shapes:
        sys.exit("icon.svg has no rectangles to draw")
    images = {}
    icons = os.path.join(ROOT, "icons")
    os.makedirs(icons, exist_ok=True)
    for size in SIZES:
        images[size] = render(width, height, shapes, size)
        images[size].save(os.path.join(icons, "icon-{}.png".format(size)), format="PNG", optimize=True)
    images[1024].save(os.path.join(ROOT, "icon.png"), format="PNG", optimize=True)
    write_ico(images, os.path.join(ROOT, "icon.ico"), ICO_SIZES)

    shots = os.path.join(ROOT, "docs", "screenshots")
    os.makedirs(shots, exist_ok=True)
    for size in (256, 64):
        images[size].save(os.path.join(shots, "icon-new-{}.png".format(size)), format="PNG", optimize=True)

    print("icon.svg {}x{}, {} shapes".format(width, height, len(shapes)))
    print("icons", " ".join(str(s) for s in SIZES), "| ico", ICO_SIZES)


if __name__ == "__main__":
    main()
