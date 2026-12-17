"""Render the app icon at every size from `icon.svg`, and pack the `.ico`.

`icon.svg` is the source: this script reads its rounded tiles, circles, gradients,
clipped scene groups and curved paths and fills them, rather than drawing a picture
of its own. It writes

  icons/icon-{1024,512,256,128,64,48,32,24,16}.png   the sizes Windows asks for
  icon.png                                           what `nsh package --icon` takes
  icon.ico                                           the 16/24/32/48/64/128/256 an exe carries
  docs/screenshots/icon-new-256.png, -64.png         the previews the docs link

Editing the icon means editing the SVG; running this again brings every size with it.
The tile has rounded corners, so the PNGs carry alpha outside the tile.

    python scripts/make-icon.py
"""
import os
import re
import struct
import sys
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw

SVG_NS = "{http://www.w3.org/2000/svg}"
SIZES = [1024, 512, 256, 128, 64, 48, 32, 24, 16]
ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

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
            self.stops.append(
                (
                    float(offset.rstrip("%")) / (100 if offset.endswith("%") else 1),
                    colour(stop.get("stop-color", "#000000")),
                )
            )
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


def path_subpaths(data):
    """A path's subpaths as polygons `[(x, y), ...]`, from M, L, C and Z commands."""
    tokens = re.findall(r"[MLCZmlcz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", data)
    subpaths = []
    points = []
    x = y = 0.0
    started = False
    start_x = start_y = 0.0
    index = 0
    command = None
    while index < len(tokens):
        token = tokens[index]
        if token.isalpha():
            command = token
            index += 1
            if command in "Zz":
                if points:
                    subpaths.append(points)
                points = []
                x, y = start_x, start_y
                started = False
                continue
        if command is None:
            break

        def take(count):
            nonlocal index
            values = [float(v) for v in tokens[index : index + count]]
            index += count
            return values

        if command in "Mm":
            px, py = take(2)
            if command == "m":
                px += x
                py += y
            if points:
                subpaths.append(points)
                points = []
            x, y = px, py
            start_x, start_y = x, y
            points.append((x, y))
            started = True
            command = "l" if command == "m" else "L"
        elif command in "Ll":
            px, py = take(2)
            if command == "l":
                px += x
                py += y
            x, y = px, py
            points.append((x, y))
        elif command in "Cc":
            x1, y1, x2, y2, px, py = take(6)
            if command == "c":
                x1 += x
                y1 += y
                x2 += x
                y2 += y
                px += x
                py += y
            x0, y0 = x, y
            steps = 24
            for step in range(1, steps + 1):
                t = step / steps
                u = 1 - t
                bx = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * px
                by = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * py
                points.append((bx, by))
            x, y = px, py
        else:
            raise ValueError("unsupported path command: {}".format(command))
    if points:
        subpaths.append(points)
    return subpaths


def read_svg(path):
    """The SVG's viewport and its drawing operations, in document order."""
    root = ET.parse(path).getroot()
    width = int(float(root.get("width", 0)) or 0)
    height = int(float(root.get("height", 0)) or 0)
    view = root.get("viewBox")
    if view:
        _, _, width, height = (float(v) for v in re.split(r"[ ,]+", view.strip()))
    width, height = int(width), int(height)

    gradients = {}
    clips = {}
    for node in root.iter(SVG_NS + "linearGradient"):
        gradients[node.get("id")] = Gradient(node)
    for node in root.iter(SVG_NS + "clipPath"):
        shapes = []
        for child in node:
            tag = child.tag.replace(SVG_NS, "")
            if tag == "rect":
                shapes.append(
                    {
                        "kind": "rect",
                        "x": number(child, "x"),
                        "y": number(child, "y"),
                        "w": number(child, "width"),
                        "h": number(child, "height"),
                        "rx": number(child, "rx", number(child, "ry")),
                    }
                )
            elif tag == "circle":
                shapes.append(
                    {
                        "kind": "circle",
                        "cx": number(child, "cx"),
                        "cy": number(child, "cy"),
                        "r": number(child, "r"),
                    }
                )
        clips[node.get("id")] = shapes

    shapes = []

    def paint_of(node, inherited):
        paint = node.get("fill", inherited)
        if paint is None or paint == "none":
            return None
        if paint.startswith("url("):
            return gradients[paint[5:-1].lstrip("#")]
        return colour(paint)

    def clip_of(value):
        if not value:
            return None
        name = value[value.find("#") + 1 :].rstrip(")")
        return clips.get(name)

    def walk(node, inherited_fill, inherited_clip):
        fill = node.get("fill", inherited_fill)
        clip = clip_of(node.get("clip-path")) or inherited_clip
        for child in node:
            tag = child.tag.replace(SVG_NS, "")
            if tag in ("defs", "clipPath", "linearGradient"):
                continue
            if tag == "g":
                walk(child, fill, clip)
                continue
            paint = paint_of(child, fill)
            if paint is None:
                continue
            shape = {"fill": paint, "clip": clip}
            if tag == "rect":
                shape.update(
                    {
                        "kind": "rect",
                        "x": number(child, "x"),
                        "y": number(child, "y"),
                        "w": number(child, "width"),
                        "h": number(child, "height"),
                        "rx": number(child, "rx", number(child, "ry")),
                    }
                )
            elif tag == "circle":
                shape.update(
                    {
                        "kind": "circle",
                        "cx": number(child, "cx"),
                        "cy": number(child, "cy"),
                        "r": number(child, "r"),
                    }
                )
            elif tag == "path":
                shape.update({"kind": "path", "subpaths": path_subpaths(child.get("d", ""))})
            else:
                continue
            shapes.append(shape)

    walk(root, None, None)
    return width, height, shapes


def gradient_field(gradient, bounds, pixel_width, pixel_height):
    """The gradient filled in over `bounds` at `pixel_width` x `pixel_height`."""
    step = 128
    small = Image.new("RGB", (step, step))
    pixels = small.load()
    x0, y0, x1, y1 = bounds
    bw = x1 - x0 or 1.0
    bh = y1 - y0 or 1.0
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
    return small.resize((max(1, pixel_width), max(1, pixel_height)), Image.BILINEAR)


def shape_bounds(shape):
    if shape["kind"] == "rect":
        return (shape["x"], shape["y"], shape["x"] + shape["w"], shape["y"] + shape["h"])
    if shape["kind"] == "circle":
        return (
            shape["cx"] - shape["r"],
            shape["cy"] - shape["r"],
            shape["cx"] + shape["r"],
            shape["cy"] + shape["r"],
        )
    xs = [p[0] for sub in shape["subpaths"] for p in sub]
    ys = [p[1] for sub in shape["subpaths"] for p in sub]
    return (min(xs), min(ys), max(xs), max(ys))


def draw_shape_mask(size, shape, unit):
    """A shape as an `L` mask at the supersampled size."""
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    fill = 255
    if shape["kind"] == "rect":
        x = round(shape["x"] * unit)
        y = round(shape["y"] * unit)
        right = round((shape["x"] + shape["w"]) * unit)
        bottom = round((shape["y"] + shape["h"]) * unit)
        box = [x, y, max(x, right - 1), max(y, bottom - 1)]
        radius = shape.get("rx", 0) * unit
        if radius > 0:
            draw.rounded_rectangle(box, radius=radius, fill=fill)
        else:
            draw.rectangle(box, fill=fill)
    elif shape["kind"] == "circle":
        cx, cy, r = shape["cx"] * unit, shape["cy"] * unit, shape["r"] * unit
        draw.ellipse([round(cx - r), round(cy - r), round(cx + r) - 1, round(cy + r) - 1], fill=fill)
    else:
        for subpath in shape["subpaths"]:
            if len(subpath) >= 3:
                draw.polygon([(round(x * unit), round(y * unit)) for x, y in subpath], fill=fill)
    return mask


def optical_small(shapes):
    """Small-size master for 16 and 24 pixels: three larger perforations per row.

    Six 44-unit holes are 0.7 pixels across at 16 px and blur into a grey fringe.
    Three holes of 88 x 48 units, centred in each strip, keep the film-frame read
    sharp without touching the 32 px and larger renders.
    """
    holes = []
    out = []
    for shape in shapes:
        if (shape["kind"] == "rect" and shape.get("rx") == 10 and shape["w"] == 44 and shape["h"] == 30):
            holes.append(shape)
        else:
            out.append(shape)
    if holes:
        first = holes[0]
        for y in sorted({shape["y"] for shape in holes}):
            top = 215 if y < 500 else 761
            for x in (336, 468, 600):
                out.append({"kind": "rect", "x": x, "y": top, "w": 88, "h": 48, "rx": 16, "fill": first["fill"], "clip": None})
    return out


def render(width, height, shapes, target):
    """The icon at `target` pixels square: drawn large on alpha, then averaged down.

    Averaging (BOX) rather than a smoother filter: at 16 pixels the film strip is
    8 across, and a filter with negative lobes rings around edges that sharp.
    """
    if target <= 24:
        shapes = optical_small(shapes)
    scale = 8 if target <= 64 else 4 if target <= 256 else 2
    size = target * scale
    unit = size / width
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    for shape in shapes:
        mask = draw_shape_mask(size, shape, unit)
        if shape.get("clip"):
            clip_mask = None
            for clipped in shape["clip"]:
                part = draw_shape_mask(size, clipped, unit)
                clip_mask = part if clip_mask is None else Image.composite(part, Image.new("L", (size, size), 0), clip_mask)
            mask = Image.composite(mask, Image.new("L", (size, size), 0), clip_mask)
        fill = shape["fill"]
        layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        if isinstance(fill, Gradient):
            x0, y0, x1, y1 = shape_bounds(shape)
            left, top = round(x0 * unit), round(y0 * unit)
            right, bottom = round(x1 * unit), round(y1 * unit)
            field = gradient_field(fill, (x0, y0, x1, y1), right - left, bottom - top)
            layer.paste(field, (left, top))
        else:
            layer = Image.new("RGBA", (size, size), fill + (255,))
        layer.putalpha(mask)
        canvas = Image.alpha_composite(canvas, layer)

    return canvas.resize((target, target), Image.BOX)


def dib(image):
    """The image as a 32bpp DIB an icon entry can hold: BGRA rows bottom-up, plus the mask.

    A DIB entry rather than a PNG one for the small sizes: Windows reads a PNG entry for
    the 256 one, but LoadImage and the shell's own icon reader take a DIB for 16 to 128.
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
    stride = ((width + 31) // 32) * 4
    mask_rows = []
    for y in range(height - 1, -1, -1):
        bits = 0
        row = bytearray(stride)
        for x in range(width):
            if pixels[x, y][3] < 128:
                row[x // 8] |= 0x80 >> (x % 8)
        mask_rows.append(bytes(row))
    mask = b"".join(mask_rows)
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
        sys.exit("icon.svg has no shapes to draw")
    images = {}
    icons = os.path.join(ROOT, "icons")
    os.makedirs(icons, exist_ok=True)
    # Drop sizes an older icon set had that this one no longer writes.
    for name in os.listdir(icons):
        match = re.fullmatch(r"icon-(\d+)\.png", name)
        if match and int(match.group(1)) not in SIZES:
            os.unlink(os.path.join(icons, name))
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
