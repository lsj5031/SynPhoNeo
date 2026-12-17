#!/usr/bin/env python3
"""Downloads the 60 real, freely licensed photos the promo fixture NAS serves.

The photos are picked from the sample library list in docs/sample-library.md
(Picsum / Unsplash License) and saved as t0.jpg .. t59.jpg, the names
test/.visual/mock_dsm.py serves. They are cached outside the repo, in
%TEMP%/synphoneo-promo/thumbs by default, and are not committed.

    python tools/promo/fetch_photos.py
    python tools/promo/fetch_photos.py --out C:/some/folder
"""
import argparse
import concurrent.futures
import json
import os
import re
import sys
import tempfile
import urllib.request

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
LIST = os.path.join(ROOT, "docs", "sample-library.md")
COUNT = 60
WIDTH, HEIGHT = 800, 600


def sample_rows():
    rows = []
    with open(LIST, encoding="utf-8") as fh:
        for line in fh:
            m = re.match(
                r"\|\s*(\d+)\s*\|\s*`([^`]+)`\s*\|[^|]+\|\s*Picsum\s*\|\s*(\d+)\s*\|\s*([^|]*)\|\s*([^|]*)\|\s*([^|]*)\|",
                line,
            )
            if m:
                rows.append(
                    {
                        "index": int(m.group(1)),
                        "file": m.group(2).strip(),
                        "picsum": int(m.group(3)),
                        "creator": m.group(4).strip(),
                        "page": m.group(5).strip(),
                        "licence": m.group(6).strip(),
                    }
                )
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--out",
        default=os.path.join(tempfile.gettempdir(), "synphoneo-promo", "thumbs"),
    )
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    rows = sample_rows()
    if len(rows) < COUNT:
        sys.exit(f"only {len(rows)} Picsum rows in {LIST}")
    step = len(rows) // COUNT
    picked = [rows[i * step] for i in range(COUNT)]

    def fetch(i):
        row = picked[i]
        dst = os.path.join(args.out, f"t{i}.jpg")
        if os.path.exists(dst) and os.path.getsize(dst) > 5000:
            return i, row, os.path.getsize(dst), "cached"
        url = f"https://picsum.photos/id/{row['picsum']}/{WIDTH}/{HEIGHT}"
        req = urllib.request.Request(url, headers={"User-Agent": "SynPhoNeo-promo/1.0"})
        with urllib.request.urlopen(req, timeout=60) as res:
            data = res.read()
        if len(data) < 5000:
            raise RuntimeError(f"short response for {url}")
        with open(dst, "wb") as fh:
            fh.write(data)
        return i, row, len(data), "downloaded"

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(fetch, i) for i in range(COUNT)]
        for fut in concurrent.futures.as_completed(futures):
            results.append(fut.result())

    results.sort(key=lambda r: r[0])
    sources = [
        {
            "thumb": f"t{i}.jpg",
            "sample": row["file"],
            "picsum_id": row["picsum"],
            "creator": row["creator"],
            "page": row["page"],
            "licence": row["licence"],
        }
        for i, row, _, _ in results
    ]
    with open(os.path.join(args.out, "sources.json"), "w", encoding="utf-8") as fh:
        json.dump(sources, fh, ensure_ascii=False, indent=2)
    total = sum(size for _, _, size, _ in results)
    print(f"{len(results)} photos in {args.out} ({total // 1024} KB)")


if __name__ == "__main__":
    main()
