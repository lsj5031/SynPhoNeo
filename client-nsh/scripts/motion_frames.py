"""Turn one grab into what a person can look at: a GIF and an APNG of the move, and
a CSV of what each frame shows.

    python scripts/motion_frames.py --raw RAW_DIR --move lightbox-open --out docs/motion

`RAW_DIR` holds `frames.bin` and `frames.csv` from `scripts/motion-grab`. The grab
writes a frame only when its pixels changed, so a frame missing from the CSV is the
one before it, still on screen; this script carries it forward and keeps the real
time of every frame.

What the CSV says, per frame, is what the eye gets: how far the picture still is
from where it ends (`dist_end`), how far it has come from where it started
(`dist_start`), the share of the way it has travelled (`progress`), and the box of
what moved since the frame before (`bx,by,bw,bh`). A progress that falls back, or a
box that jumps back, is a stutter.
"""
import argparse
import csv
import json
import os

import numpy as np
from PIL import Image

FRAME_MS = 1000.0 / 60.0


def load(raw):
    with open(os.path.join(raw, "frames.csv"), newline="") as handle:
        rows = list(csv.DictReader(handle))
    if not rows:
        raise SystemExit(f"no frames in {raw}")
    data = open(os.path.join(raw, "frames.bin"), "rb").read()
    width, height = int(rows[0]["w"]), int(rows[0]["h"])
    size = width * height * 3
    written = [(int(row["frame"]), float(row["t_ms"]), int(row["offset"])) for row in rows]
    last = written[-1][0]
    frames, times = [], []
    cursor = 0
    for index in range(last + 1):
        while cursor + 1 < len(written) and written[cursor + 1][0] <= index:
            cursor += 1
        offset = written[cursor][2]
        frames.append(np.frombuffer(data[offset:offset + size], dtype=np.uint8).reshape(height, width, 3))
        # A frame nobody wrote was still on screen: it was taken between the one
        # written before it and the next one, so its time is read between theirs.
        here, moment = written[cursor][0], written[cursor][1]
        if here == index or cursor + 1 >= len(written):
            times.append(moment)
        else:
            after_frame, after_time = written[cursor + 1][0], written[cursor + 1][1]
            share = (index - here) / (after_frame - here)
            times.append(moment + (after_time - moment) * share)
    return width, height, frames, times


def luma(image):
    return image.astype(np.int16).mean(axis=2)


def window(frames, times, started, at, after_ms=1400.0):
    """The frames of the move: from just before it starts to a moment after it lands.

    `started` is when the grab began (its `meta.json`), `at` the wall time of the
    test's mark, both in milliseconds since the epoch. The mark is made before the
    press, and a press waits for the app to be quiet first, so the move can begin a
    second or two later: the move's first frame is the first real change after the
    mark, not the mark itself.
    """
    difference = [float(np.abs(luma(frames[i]) - luma(frames[i - 1])).mean()) for i in range(1, len(frames))]
    since = at - started - 60
    loud = [i + 1 for i, value in enumerate(difference) if times[i + 1] >= since and value > 0.5]
    quiet = [i + 1 for i, value in enumerate(difference) if times[i + 1] >= since and value > 0.25]
    if not quiet:
        raise SystemExit(f"nothing moved after the mark at {at}")
    first = (loud or quiet)[0]
    begin = max(0, first - 3)
    end = begin
    while end + 1 < len(frames) and times[end + 1] - times[first] <= after_ms:
        end += 1
    return begin, end, first, quiet[-1] if quiet[-1] <= end else end


def measure(frames, times, begin, end, out_csv):
    start = luma(frames[begin])
    finish = luma(frames[end])
    distance = float(np.abs(finish - start).mean()) or 1.0
    rows, previous = [], None
    for index in range(begin, end + 1):
        now = luma(frames[index])
        if previous is None:
            box = (0, 0, 0, 0)
        else:
            mask = np.abs(now - previous) > 2
            ys, xs = np.nonzero(mask)
            box = (0, 0, 0, 0) if xs.size == 0 else (int(xs.min()), int(ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1))
        previous = now
        rows.append({
            "frame": index - begin,
            "t_ms": round(times[index] - times[begin], 1),
            # How long this frame was on screen before the next one: the sample
            # interval the host could hold, which is not always 16.7 ms.
            "gap_ms": round(times[index] - times[index - 1], 1) if index > begin else 0.0,
            "dist_start": round(float(np.abs(now - start).mean()), 3),
            "dist_end": round(float(np.abs(now - finish).mean()), 3),
            # 0 at the frame it starts from, 1 at the frame it ends on.
            "progress": round(1.0 - float(np.abs(now - finish).mean()) / distance, 4),
            "luma": round(float(now.mean()), 2),
            "bx": box[0], "by": box[1], "bw": box[2], "bh": box[3],
        })
    with open(out_csv, "w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    return rows


def save(frames, times, begin, end, out_dir, move):
    cut = frames[begin:end + 1]
    # A GIF counts time in hundredths of a second, so 16.7 cannot be said: 20 is the
    # nearest it has, and the GIF runs about a fifth slow. The APNG keeps the truth.
    delays = []
    for index in range(begin, end + 1):
        gap = (times[index + 1] - times[index]) if index < end else FRAME_MS
        delays.append(max(10, int(round(gap / 10.0)) * 10))
    small = [Image.fromarray(frame).resize((480, round(480 * frame.shape[0] / frame.shape[1])), Image.LANCZOS) for frame in cut]
    palette = [image.quantize(colors=192, method=Image.MEDIANCUT) for image in small]
    gif = os.path.join(out_dir, f"{move}.gif")
    palette[0].save(gif, save_all=True, append_images=palette[1:], duration=delays, loop=0, optimize=True, disposal=1)
    apng = os.path.join(out_dir, f"{move}.png")
    small[0].save(apng, save_all=True, append_images=small[1:], duration=[round(delay, 1) for delay in delays], loop=0, format="PNG")
    return gif, apng, len(cut)


def judge(rows):
    """The numbers that say whether it stutters, and whether it lands twice."""
    progress = [row["progress"] for row in rows]
    back = [rows[i]["frame"] for i in range(1, len(progress)) if progress[i] - progress[i - 1] < -0.01]
    still = [rows[i]["frame"] for i in range(1, len(progress)) if 0.02 < progress[i - 1] < 0.98 and abs(progress[i] - progress[i - 1]) <= 0.005]
    gaps = [rows[i]["t_ms"] - rows[i - 1]["t_ms"] for i in range(1, len(rows))]
    moving = [row for row in rows if 0.02 < row["progress"] < 0.98]
    return {
        "frames": len(rows),
        "duration_ms": round(rows[-1]["t_ms"] - rows[0]["t_ms"], 1),
        "motion_ms": round(moving[-1]["t_ms"] - moving[0]["t_ms"], 1) if len(moving) > 1 else 0,
        "backwards": back,
        "stalled": still,
        "max_gap_ms": round(max(gaps), 1) if gaps else 0,
        "median_gap_ms": round(sorted(gaps)[len(gaps) // 2], 1) if gaps else 0,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--raw", required=True)
    parser.add_argument("--move", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--report", default="")
    parser.add_argument("--at", type=float, required=True, help="the test's mark, ms since the epoch")
    parser.add_argument("--after-ms", type=float, default=1400.0)
    args = parser.parse_args()

    _, _, frames, times = load(args.raw)
    started = json.load(open(os.path.join(args.raw, "meta.json")))["started_ms"]
    os.makedirs(args.out, exist_ok=True)
    begin, end, first, last = window(frames, times, started, args.at, after_ms=args.after_ms)
    rows = measure(frames, times, begin, end, os.path.join(args.out, f"{args.move}.csv"))
    gif, apng, count = save(frames, times, begin, end, args.out, args.move)
    summary = {
        "move": args.move,
        "gif": gif.replace(os.sep, "/"),
        "apng": apng.replace(os.sep, "/"),
        "frames": count,
        "first_change_ms": round(times[first] - times[begin], 1),
        **judge(rows),
    }
    print(json.dumps(summary, ensure_ascii=False))
    if args.report:
        with open(args.report, "a") as handle:
            handle.write(json.dumps(summary, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
