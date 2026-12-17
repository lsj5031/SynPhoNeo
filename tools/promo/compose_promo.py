#!/usr/bin/env python3
"""Composes the SynPhoNeo promo video from the raw takes and the Horizon brand.

The raw takes come from tools/promo/record-promo.ps1 (real app window, fixture NAS,
24 fps). This script adds the deep-teal brand background, the stacked lockup, short
captions, the outro with the site URL, and encodes:

    site/assets/video/synphoneo-promo.mp4   H.264, 1920x1080, 24 fps, silent
    site/assets/video/synphoneo-promo.webm  VP9 fallback
    site/assets/video/synphoneo-promo-poster.png

    python tools/promo/compose_promo.py
    python tools/promo/compose_promo.py --preview   # a contact sheet, no encode
"""
import argparse
import glob
import math
import os
import shutil
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
BRAND = os.path.join(ROOT, "client-nsh", "assets", "brand")
OUT_DIR = os.path.join(ROOT, "site", "assets", "video")

W, H = 1920, 1080
FPS = 24
WIN_W, WIN_H = 1600, 900
WIN_X, WIN_Y = 160, 150
WIN_RADIUS = 20
OVERLAP = 0.4

CREAM = (245, 240, 228)
MINT = (155, 240, 223)
SUNRISE_1 = (255, 210, 122)
SUNRISE_2 = (255, 125, 82)
DEEP = (7, 43, 53)
TEAL = (18, 87, 106)

SEGOE_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
SEGOE_REG = "C:/Windows/Fonts/segoeui.ttf"
SEGOE_SEMI = "C:/Windows/Fonts/seguisb.ttf"


def font(path, size):
    for candidate in (path, SEGOE_BOLD, SEGOE_REG):
        if os.path.exists(candidate):
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def gradient_bg():
    """Deep teal diagonal with a soft sunrise and mint glow."""
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    t = (x / W * 0.55 + y / H * 0.45)[..., None]
    c1 = np.array(TEAL, dtype=np.float32)
    c2 = np.array(DEEP, dtype=np.float32)
    arr = c1[None, None, :] * (1 - t) + c2[None, None, :] * t

    def glow(cx, cy, radius, color, strength):
        d2 = ((x - cx) ** 2 + (y - cy) ** 2) / (radius ** 2)
        g = np.exp(-d2) * strength
        return g[..., None] * np.array(color, dtype=np.float32)[None, None, :]

    arr += glow(1720, -80, 760, SUNRISE_1, 0.20)
    arr += glow(80, 1120, 820, MINT, 0.10)
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def rounded_mask(w, h, radius):
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
    return mask


def find_chrome():
    candidates = [
        os.environ.get("CHROME", ""),
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    ]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    raise RuntimeError("Chrome or Edge is needed to render the brand SVGs")


def render_svg(svg_name, out_png, width, height, work):
    svg = os.path.join(BRAND, svg_name).replace("\\", "/")
    html = os.path.join(work, f"{os.path.splitext(svg_name)[0]}.html")
    with open(html, "w", encoding="utf-8") as fh:
        fh.write(
            "<!doctype html><html><head><style>"
            "html,body{margin:0;padding:0;background:transparent}"
            f"img{{display:block;width:{width}px;height:{height}px}}"
            f"</style></head><body><img src=\"file:///{svg}\"></body></html>"
        )
    profile = os.path.join(work, "chrome-profile")
    subprocess.run(
        [
            find_chrome(),
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--default-background-color=00000000",
            f"--user-data-dir={profile}",
            f"--window-size={width},{height}",
            f"--screenshot={out_png}",
            "file:///" + html.replace("\\", "/"),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return Image.open(out_png).convert("RGBA")


def draw_spaced(draw, xy, text, fnt, fill, spacing=3):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + spacing


def make_pill(text, fnt, pad_x=30, pad_y=16):
    probe = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    bbox = probe.textbbox((0, 0), text, font=fnt)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    w, h = int(tw + pad_x * 2), int(th + pad_y * 2 + 4)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    t = (x / max(1, w - 1) * 0.5 + y / max(1, h - 1) * 0.5)[..., None]
    c1 = np.array(SUNRISE_1, dtype=np.float32)
    c2 = np.array(SUNRISE_2, dtype=np.float32)
    arr = (c1[None, None, :] * (1 - t) + c2[None, None, :] * t).astype(np.uint8)
    pill = Image.fromarray(arr, "RGB").convert("RGBA")
    pill.putalpha(rounded_mask(w, h, h // 2))
    d = ImageDraw.Draw(pill)
    d.text(((w - tw) / 2 - bbox[0], (h - th) / 2 - bbox[1]), text, font=fnt, fill=DEEP + (255,))
    return pill


def extract_frames(raw, out_dir, start, duration):
    if os.path.isdir(out_dir):
        shutil.rmtree(out_dir)
    os.makedirs(out_dir, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", raw,
            "-vf", f"fps={FPS},scale={WIN_W}:{WIN_H}:flags=lanczos",
            "-q:v", "2", os.path.join(out_dir, "%04d.jpg"),
        ],
        check=True,
        stderr=subprocess.DEVNULL,
    )
    files = sorted(glob.glob(os.path.join(out_dir, "*.jpg")))
    if not files:
        raise RuntimeError(f"no frames extracted from {raw}")
    return [Image.open(f).convert("RGB") for f in files]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--raw-dir", default=os.path.join(tempfile.gettempdir(), "synphoneo-promo", "raw"))
    parser.add_argument("--out-dir", default=OUT_DIR)
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--no-encode", action="store_true")
    args = parser.parse_args()

    work = os.path.join(tempfile.gettempdir(), "synphoneo-promo", "compose")
    os.makedirs(work, exist_ok=True)
    os.makedirs(args.out_dir, exist_ok=True)

    lockup = render_svg("lockup-stacked-dark.svg", os.path.join(work, "lockup.png"), 1044, 509, work)
    mark = render_svg("mark.svg", os.path.join(work, "mark.png"), 256, 256, work)

    # --- brand intro ---------------------------------------------------------
    intro_bg = gradient_bg()
    intro_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    lock_w = 480
    lock_h = int(lock_w * lockup.height / lockup.width)
    lock_img = lockup.resize((lock_w, lock_h), Image.LANCZOS)
    intro_layer.alpha_composite(lock_img, ((W - lock_w) // 2, 280))
    d = ImageDraw.Draw(intro_layer)
    sub = "Browse a Synology Photos library from your desktop."
    sub_font = font(SEGOE_REG, 42)
    sw = d.textlength(sub, font=sub_font)
    d.text(((W - sw) / 2, 280 + lock_h + 64), sub, font=sub_font, fill=CREAM + (255,))
    intro_full = Image.alpha_composite(intro_bg.convert("RGBA"), intro_layer).convert("RGB")

    # --- app scene backgrounds ----------------------------------------------
    base_bg = gradient_bg().convert("RGBA")
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [WIN_X - 8, WIN_Y + 14, WIN_X + WIN_W + 8, WIN_Y + WIN_H + 34],
        radius=WIN_RADIUS + 10,
        fill=(0, 0, 0, 150),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(34))
    app_bg = Image.alpha_composite(base_bg, shadow).convert("RGB")
    mask = rounded_mask(WIN_W, WIN_H, WIN_RADIUS)
    border = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle(
        [WIN_X, WIN_Y, WIN_X + WIN_W - 1, WIN_Y + WIN_H - 1],
        radius=WIN_RADIUS,
        outline=CREAM + (46,),
        width=2,
    )

    caption_font = font(SEGOE_BOLD, 46)
    eyebrow_font = font(SEGOE_BOLD, 22)

    def caption_bg(eyebrow, caption):
        img = app_bg.copy().convert("RGBA")
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([WIN_X, 56, WIN_X + 34, 60], radius=2, fill=SUNRISE_1 + (255,))
        draw_spaced(d, (WIN_X + 48, 44), eyebrow.upper(), eyebrow_font, MINT + (255,), 3)
        d.text((WIN_X, 78), caption, font=caption_font, fill=CREAM + (255,))
        m = mark.resize((46, 46), Image.LANCZOS)
        img.alpha_composite(m, (W - WIN_X - 46, 46))
        return img.convert("RGB")

    # --- raw takes -----------------------------------------------------------
    raw = args.raw_dir
    takes = {
        "timeline": ("timeline.mkv", 0.15, 3.60),
        "lightbox": ("lightbox.mkv", 0.15, 6.50),
        "album": ("album.mkv", 0.15, 7.20),
        "search": ("search.mkv", 0.15, 4.20),
        "dark": ("dark.mkv", 0.15, 4.80),
    }
    frames = {}
    for name, (file, start, dur) in takes.items():
        path = os.path.join(raw, file)
        if not os.path.exists(path):
            sys.exit(f"missing raw take: {path}")
        frames[name] = extract_frames(path, os.path.join(work, "frames", name), start, dur)

    scenes = [
        {"name": "intro", "duration": 5.0},
        {"name": "timeline", "duration": 3.6, "eyebrow": "Timeline", "caption": "Scroll your whole library"},
        {"name": "lightbox", "duration": 6.5, "eyebrow": "Lightbox", "caption": "Open, zoom, step through"},
        {"name": "album", "duration": 7.2, "eyebrow": "Albums", "caption": "Albums grouped by month"},
        {"name": "search", "duration": 4.2, "eyebrow": "Search", "caption": "Find photos by file name"},
        {"name": "dark", "duration": 4.8, "eyebrow": "Appearance", "caption": "Light or dark. Your choice."},
        {"name": "outro", "duration": 6.0},
    ]
    for i, sc in enumerate(scenes):
        sc["start"] = 0.0 if i == 0 else scenes[i - 1]["start"] + scenes[i - 1]["duration"] - OVERLAP
        sc["end"] = sc["start"] + sc["duration"]
        if "caption" in sc:
            sc["bg"] = caption_bg(sc["eyebrow"], sc["caption"])
    total = scenes[-1]["end"]

    # --- outro ---------------------------------------------------------------
    outro_bg = gradient_bg()
    outro_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ol = lockup.resize((320, int(320 * lockup.height / lockup.width)), Image.LANCZOS)
    outro_layer.alpha_composite(ol, (120, 250))
    d = ImageDraw.Draw(outro_layer)
    url = "lsj5031.github.io/SynPhoNeo"
    url_font = font(SEGOE_BOLD, 44)
    d.text((120, 470), url, font=url_font, fill=CREAM + (255,))
    pill = make_pill("Free download for Windows", font(SEGOE_BOLD, 28))
    outro_layer.alpha_composite(pill, (120, 556))
    # The dark app frame on the right.
    dark_frames = frames["dark"]
    dark_pick = dark_frames[min(len(dark_frames) - 1, int((3.2 - 0.15) * FPS))]
    ow, oh = 820, 461
    dark_small = dark_pick.resize((ow, oh), Image.LANCZOS)
    omask = rounded_mask(ow, oh, 14)
    oshadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(oshadow).rounded_rectangle([970, 330, 970 + ow + 10, 330 + oh + 24], radius=22, fill=(0, 0, 0, 150))
    oshadow = oshadow.filter(ImageFilter.GaussianBlur(28))
    outro_full = Image.alpha_composite(outro_bg.convert("RGBA"), oshadow)
    outro_full.paste(dark_small, (980, 310), omask)
    ImageDraw.Draw(outro_full).rounded_rectangle([980, 310, 980 + ow - 1, 310 + oh - 1], radius=14, outline=CREAM + (46,), width=2)
    outro_full = Image.alpha_composite(outro_full, outro_layer).convert("RGB")

    def render_scene(sc, t):
        local = t - sc["start"]
        name = sc["name"]
        if name == "intro":
            a = ease(local / 0.9)
            return Image.blend(intro_bg, intro_full, a)
        if name == "outro":
            a = ease(local / 0.9)
            return Image.blend(outro_bg, outro_full, a)
        idx = int(round(local * FPS))
        seq = frames[name]
        frame = seq[min(max(idx, 0), len(seq) - 1)]
        img = sc["bg"].copy()
        img.paste(frame, (WIN_X, WIN_Y), mask)
        return Image.alpha_composite(img.convert("RGBA"), border).convert("RGB")

    def frame_at(t):
        active = []
        for i, sc in enumerate(scenes):
            if t < sc["start"] or t >= sc["end"]:
                continue
            w = 1.0
            if i > 0 and t < sc["start"] + OVERLAP:
                w = (t - sc["start"]) / OVERLAP
            elif i < len(scenes) - 1 and t > sc["end"] - OVERLAP:
                w = (sc["end"] - t) / OVERLAP
            active.append((sc, max(0.0, min(1.0, w))))
        if not active:
            return intro_bg
        if len(active) == 1:
            return render_scene(active[0][0], t)
        (sa, wa), (sb, wb) = active[0], active[1]
        a = render_scene(sa, t)
        b = render_scene(sb, t)
        return Image.blend(a, b, wb / max(1e-6, wa + wb))

    if args.preview:
        picks = [0.8, 2.5, 6.0, 10.5, 16.0, 22.0, 26.5, 31.5]
        sheet = Image.new("RGB", (4 * 480, 2 * 270), (0, 0, 0))
        for i, t in enumerate(picks):
            fr = frame_at(t).resize((480, 270), Image.LANCZOS)
            sheet.paste(fr, ((i % 4) * 480, (i // 4) * 270))
        out = os.path.join(work, "preview-sheet.jpg")
        sheet.save(out, quality=88)
        print(out)
        return

    # Poster from the lightbox scene, where the coffee photo is zoomed.
    poster_t = next(sc["start"] for sc in scenes if sc["name"] == "lightbox") + 3.1
    poster = frame_at(poster_t)
    poster_path = os.path.join(args.out_dir, "synphoneo-promo-poster.png")
    poster.save(poster_path, optimize=True)
    print("poster", poster_path)

    if args.no_encode:
        return

    mp4 = os.path.join(args.out_dir, "synphoneo-promo.mp4")
    webm = os.path.join(args.out_dir, "synphoneo-promo.webm")
    total_frames = int(round(total * FPS))
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-c:v", "libx264", "-preset", "slow", "-crf", "20",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(total_frames):
        t = i / FPS
        proc.stdin.write(frame_at(t).tobytes())
        if i % 120 == 0:
            print(f"frame {i}/{total_frames}", flush=True)
    proc.stdin.close()
    if proc.wait() != 0:
        sys.exit("ffmpeg mp4 encode failed")
    print("mp4", mp4, os.path.getsize(mp4) // 1024, "KB")

    # VP9 fallback, stepping the quality down until it fits the same budget.
    budget = 15 * 1024 * 1024
    for crf in (32, 36, 40, 44):
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error", "-i", mp4,
                "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", str(crf),
                "-row-mt", "1", "-deadline", "good", "-cpu-used", "2", "-an", webm,
            ],
            check=True,
        )
        size = os.path.getsize(webm)
        print(f"webm crf {crf}: {size // 1024} KB")
        if size <= budget:
            break
    print("webm", webm, os.path.getsize(webm) // 1024, "KB")


if __name__ == "__main__":
    main()
