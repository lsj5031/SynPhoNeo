#!/usr/bin/env python3
"""A local stand-in for DSM Photos, for the UI screenshots of states the real NAS
cannot show (errors, OTP, empty library, locked album, ...).

It speaks the same HTTP shape as the client talks to a real NAS, with the fixture
data the tests use (test/fixtures/timeline-buckets-compact.json) and thumbnails
cropped from the real README pictures under mock/thumbs/. The app under test is the
real app in a real window: only the network side is a fixture.

    python test/.visual/mock_dsm.py --port 8795 --scenario otp

`--thumbs DIR` serves another folder of t0.jpg..t59.jpg, e.g. the promo's real
sample photos (tools/promo/fetch_photos.py).
"""
import argparse
import json
import os
import socket
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.normpath(os.path.join(HERE, "..", "fixtures"))
THUMBS = os.path.join(HERE, "mock", "thumbs")

with open(os.path.join(FIXTURES, "timeline-buckets-compact.json"), encoding="utf-8") as fh:
    COMPACT = json.load(fh)

TOTAL = COMPACT["total"]
BUCKETS = COMPACT["months"]
TAG = {"id": 201, "name": "家人"}
FACET_CAMERAS = [
    {"id": 180, "name": "Canon EOS R6", "count": 60},
    {"id": 181, "name": "X-T5", "count": 40},
    {"id": 179, "name": "Pixel 5", "count": 0},
]
FACET_LENSES = [
    {"id": 89, "name": "RF 24-70mm", "cameraId": 180, "count": 60},
    {"id": 90, "name": "XF 23mm", "cameraId": 181, "count": 40},
]
FACET_TYPES = [{"id": 0, "name": "photo", "count": 220}, {"id": 1, "name": "video", "count": 20}]
# A long, realistic camera list: twelve named bodies across several brands, each
# holding photos in the facets-more scenario so no option counts zero.
MORE_CAMERAS = [
    {"id": 200, "name": "Canon EOS R5"},
    {"id": 201, "name": "Canon EOS R6 Mark II"},
    {"id": 202, "name": "NIKON Z 6II"},
    {"id": 203, "name": "NIKON Z 8"},
    {"id": 204, "name": "FUJIFILM X-T5"},
    {"id": 205, "name": "FUJIFILM X100VI"},
    {"id": 206, "name": "SONY ILCE-7M4"},
    {"id": 207, "name": "SONY ILCE-7RM5"},
    {"id": 208, "name": "Panasonic DC-S5M2"},
    {"id": 209, "name": "Panasonic DC-GH6"},
    {"id": 210, "name": "Leica Q3"},
    {"id": 211, "name": "OLYMPUS OM-1"},
]
TOP_FOLDERS = [{"id": 90, "name": "/2026", "parentId": 1000}, {"id": 104, "name": "/空文件夹", "parentId": 1000}]
CHILD_FOLDERS = {
    90: [
        {"id": 101, "name": "/2026/家庭照片", "parentId": 90},
        {"id": 102, "name": "/2026/旅行", "parentId": 90},
        {"id": 103, "name": "/2026/截图", "parentId": 90},
    ]
}
FOLDERS = [101, 102, 103]
ALBUMS = [
    {"id": 8, "name": "Big Fur and Little Fur", "itemCount": 120, "coverUnitId": 236872, "firstIndex": 0, "shared": True},
    {"id": 7, "name": "v", "itemCount": 8, "coverUnitId": 236873, "firstIndex": 200},
    {"id": 1, "name": "Z5 selected", "itemCount": 60, "coverUnitId": 236874, "firstIndex": 100},
    {"id": 9, "name": "2026 夏日", "itemCount": 40, "coverUnitId": 236875, "firstIndex": 40, "shared": True, "passphrase": "foxglove"},
    {"id": 10, "name": "2026 家庭", "itemCount": 60, "coverUnitId": 236876, "firstIndex": 100},
]
EXIF_FIELDS = [
    {"key": "Manufacturer", "value": "FUJIFILM"},
    {"key": "Model", "value": "X-T5"},
    {"key": "Lens Model", "value": "XF 23mm F1.4 R LM WR"},
    {"key": "F Number", "value": "2.8"},
    {"key": "Exposure Time", "value": "1/250"},
    {"key": "ISO", "value": "400"},
    {"key": "Date and Time", "value": "2024:06:28 23:37:34"},
]
AUTH_SUCCESS = {"success": True, "data": {"sid": "MOCK-SID", "did": "MOCK-DID", "is_portal_port": False}}

STATE = {"logins": 0, "loaded_once": False, "listed_at": None, "scenario": "normal"}


def auth_error(code):
    return {"success": False, "error": {"code": code}}


def item_times():
    out = []
    for bucket in BUCKETS:
        for i in range(bucket["count"]):
            if len(out) >= TOTAL:
                break
            # Noon UTC on a day in the month.
            day = 1 + (i % 27)
            out.append(int(time.mktime((bucket["year"], bucket["month"], day, 12, i % 60, 0, 0, 0, 0))))
    while len(out) < TOTAL:
        out.append(out[-1] if out else 1_700_000_000)
    return out


TIMES = item_times()


def videos():
    return set(range(6, TOTAL, 12))


VIDEOS = videos()


def camera_of(index):
    if index in VIDEOS:
        return None
    if STATE.get("scenario") == "facets-more":
        return 200 + (index % len(MORE_CAMERAS))
    if index % 4 == 0:
        return 180
    if index % 4 == 2:
        return 181
    return None


def lens_of(index):
    cam = camera_of(index)
    if cam == 180:
        return 89
    if cam == 181:
        return 90
    return None


def item_row(index):
    unit = 900000 + index
    video = index in VIDEOS
    return {
        "id": 800000 + index,
        "filename": f"{'VID' if video else 'IMG'}_{index + 1:05d}.{'mp4' if video else 'jpg'}",
        "type": "video" if video else "photo",
        "time": TIMES[index],
        "folder_id": FOLDERS[index % len(FOLDERS)],
        "additional": {
            "resolution": {"width": 4032, "height": 3024},
            "thumbnail": {
                "unit_id": unit,
                "cache_key": f"{unit}_{TIMES[index]}",
                "sm": "ready",
                "m": "ready",
                "xl": "ready",
                "orientation": 1,
                "resolution": {"width": 4032, "height": 3024},
            },
            **(
                {"video_meta": {"duration": 10000, "orientation": 1, "resolution_x": 640, "resolution_y": 480, "video_codec": "h264", "container_type": "mp4"}}
                if video
                else {}
            ),
        },
    }


def parse_json_array(value):
    try:
        parsed = json.loads(value)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def parse_filter(params):
    def first(name):
        return (params.get(name) or [""])[0]

    rng = parse_json_array(first("time"))
    rng = rng[0] if rng and isinstance(rng[0], dict) else {}
    folder = parse_json_array(first("folder_filter"))
    tags = parse_json_array(first("general_tag"))
    camera = parse_json_array(first("camera"))
    lens = parse_json_array(first("lens"))
    item_type = parse_json_array(first("item_type"))
    return {
        "from": rng.get("start_time") if isinstance(rng.get("start_time"), (int, float)) else None,
        "to": rng.get("end_time") if isinstance(rng.get("end_time"), (int, float)) else None,
        "folder": folder[0] if folder and isinstance(folder[0], (int, float)) else None,
        "camera": camera[0] if camera and isinstance(camera[0], (int, float)) else None,
        "lens": lens[0] if lens and isinstance(lens[0], (int, float)) else None,
        "type": item_type[0] if item_type and isinstance(item_type[0], (int, float)) else None,
        "tags": [t for t in tags if isinstance(t, (int, float))],
        "keyword": first("keyword").strip().lower(),
    }


def in_folder(index, folder):
    if folder is None:
        return True
    if folder == 104:
        return False
    if folder in (90, 1000):
        return True
    return FOLDERS[index % len(FOLDERS)] == folder


def matches(index, flt):
    if flt["from"] is not None and TIMES[index] < flt["from"]:
        return False
    if flt["to"] is not None and TIMES[index] > flt["to"]:
        return False
    if not in_folder(index, flt["folder"]):
        return False
    if flt["camera"] is not None and camera_of(index) != flt["camera"]:
        return False
    if flt["lens"] is not None and lens_of(index) != flt["lens"]:
        return False
    if flt["type"] is not None:
        if (1 if index in VIDEOS else 0) != flt["type"]:
            return False
    if flt["tags"]:
        if index % 5 != 0 or TAG["id"] not in flt["tags"]:
            return False
    if flt["keyword"]:
        name = item_row(index)["filename"].lower()
        if flt["keyword"] not in name:
            return False
    return True


def narrowed(flt):
    return any(
        [
            flt["from"] is not None,
            flt["to"] is not None,
            flt["folder"] is not None,
            flt["camera"] is not None,
            flt["lens"] is not None,
            flt["type"] is not None,
            bool(flt["tags"]),
        ]
    )


def timeline_body(buckets):
    days = [{"year": b["year"], "month": b["month"], "day": 1, "item_count": b["count"]} for b in buckets]
    return {"success": True, "data": {"section": [{"limit": len(days), "list": days}]}}


def filtered_timeline(flt):
    months = {}
    for index in range(TOTAL):
        if not matches(index, flt):
            continue
        year, month = BUCKETS[0]["year"], 1
        # Derive month from the item's bucket boundaries: walk the bucket ranges.
        upto = 0
        for b in BUCKETS:
            if index < upto + b["count"]:
                year, month = b["year"], b["month"]
                break
            upto += b["count"]
        key = (year, month)
        months[key] = months.get(key, 0) + 1
    ordered = sorted(months.items(), key=lambda kv: (-kv[0][0], -kv[0][1]))
    buckets = [{"year": y, "month": m, "count": c} for (y, m), c in ordered]
    return timeline_body(buckets)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    scenario = "normal"
    port = 8795

    def log_message(self, fmt, *args):
        pass

    def send_json(self, obj, status=200):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_bytes(self, data, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def drop(self):
        """Closes the connection with no answer: the app sees an unreachable NAS."""
        self.close_connection = True
        try:
            self.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            self.connection.close()
        except OSError:
            pass

    def do_GET(self):
        url = urlparse(self.path)
        params = parse_qs(url.query)
        api = (params.get("api") or [""])[0]
        if self.scenario == "offline-start":
            self.drop()
            return
        if api == "SYNO.Foto.Thumbnail":
            unit = int((params.get("id") or ["0"])[0] or 0)
            sc = self.scenario
            size = (params.get("size") or [""])[0]
            if sc == "image-fail":
                self.send_json({"error": "image failed"}, status=500)
                return
            if sc == "image-slow" and size == "xl":
                # Held until well after the flow takes its picture: the window is torn
                # down with the request still on the wire, so the loading state stays put.
                time.sleep(20)
            path = os.path.join(THUMBS, f"t{unit % 60}.jpg")
            try:
                with open(path, "rb") as fh:
                    self.send_bytes(fh.read(), "image/jpeg")
            except OSError:
                self.send_json({"error": "no thumb"}, status=404)
            return
        if api == "SYNO.Foto.Download":
            if self.scenario in ("video-error", "original-error"):
                self.send_json({"error": "download failed"}, status=500)
                return
            data = b""
            path = os.path.join(HERE, "mock", "sample.mp4")
            if os.path.exists(path):
                with open(path, "rb") as fh:
                    data = fh.read()
            if data:
                rng = self.headers.get("Range")
                if rng and rng.startswith("bytes="):
                    start = int(rng[6:].split("-")[0] or 0)
                    chunk = data[start:]
                    self.send_response(206)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Content-Range", f"bytes {start}-{len(data)-1}/{len(data)}")
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(len(chunk)))
                    self.end_headers()
                    self.wfile.write(chunk)
                else:
                    self.send_response(200)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                return
            self.send_json({"error": "no video"}, status=404)
            return
        self.send_json(auth_error(403))

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length).decode("utf-8", "replace") if length else ""
        params = parse_qs(body)
        if not params:
            params = parse_qs(urlparse(self.path).query)
        self.route(params)

    def route(self, params):
        def first(name):
            return (params.get(name) or [""])[0]

        api = first("api")
        method = first("method")
        sc = self.scenario
        STATE["scenario"] = sc

        if sc == "offline-start":
            self.drop()
            return

        # A filter request the NAS never answers: the app keeps the previous grid.
        if sc == "filter-fail" and api in (
            "SYNO.Foto.Browse.Timeline",
            "SYNO.Foto.Browse.Item",
            "SYNO.Foto.Search.Search",
        ):
            if parse_json_array(first("camera")):
                self.drop()
                return

        if api == "SYNO.API.Auth":
            if method == "logout":
                self.send_json({"success": True, "data": {}})
                return
            if sc == "slow-login":
                time.sleep(7)
            if sc == "bad-password":
                self.send_json(auth_error(400))
                return
            if sc == "ip-blocked":
                self.send_json(auth_error(407))
                return
            if sc == "disabled":
                self.send_json(auth_error(401))
                return
            if sc == "no-photos":
                self.send_json(auth_error(402))
                return
            if sc in ("expired", "reject-next-login"):
                STATE["logins"] += 1
                if STATE["logins"] > 1:
                    self.send_json(auth_error(400))
                    return
            if sc == "otp":
                code = first("otp_code")
                if code == "":
                    self.send_json(auth_error(403))
                    return
                if code != "123456":
                    self.send_json(auth_error(404))
                    return
            self.send_json(AUTH_SUCCESS)
            return

        if sc == "expired":
            if api == "SYNO.Foto.UserInfo":
                self.send_json({"success": True, "data": {"user_id": 1, "is_admin": False, "name": "home"}})
                return
            # Let the first timeline load finish, then the swept session answers 119.
            if STATE["listed_at"] is not None and time.time() - STATE["listed_at"] > 0.35:
                self.send_json(auth_error(119))
                return

        if (
            sc == "offline-after-load"
            and STATE["listed_at"] is not None
            and time.time() - STATE["listed_at"] > 0.35
        ):
            self.send_json({"error": "down"}, status=503)
            return

        if api == "SYNO.Foto.UserInfo":
            self.send_json({"success": True, "data": {"user_id": 1, "is_admin": False, "name": "home"}})
            return

        # A library with nothing in it: the timeline, the counts and every list say 0.
        if sc == "empty-library" and (
            api == "SYNO.Foto.Browse.Timeline"
            or api == "SYNO.Foto.Browse.Item"
            or api == "SYNO.Foto.Search.Search"
        ):
            if method in ("count", "count_with_filter", "count_item"):
                self.send_json({"success": True, "data": {"count": 0, "offset": 0}})
            elif api == "SYNO.Foto.Browse.Timeline":
                self.send_json(timeline_body([]))
            else:
                self.send_json({"success": True, "data": {"list": []}})
            return

        if api == "SYNO.Foto.Browse.Folder" and method == "list":
            if sc == "folder-slow":
                time.sleep(20)
            if sc == "folder-error":
                self.send_json(auth_error(801))
                return
            parent = int(first("id") or 0)
            level = TOP_FOLDERS if parent == 0 else CHILD_FOLDERS.get(parent, [])
            self.send_json(
                {
                    "success": True,
                    "data": {
                        "list": [
                            {"id": n["id"], "name": n["name"], "parent": n["parentId"], "owner_user_id": 2, "passphrase": "", "shared": False}
                            for n in level
                        ]
                    },
                }
            )
            return

        if api == "SYNO.Foto.Browse.GeneralTag" and method == "list":
            self.send_json({"success": True, "data": {"list": [TAG]}})
            return

        if api == "SYNO.Foto.Browse.Album" and method == "list":
            if sc == "album-list-slow":
                time.sleep(20)
            if sc == "album-error":
                self.send_json(auth_error(801))
                return
            if sc == "album-empty":
                rows = []
            elif sc == "album-zero":
                rows = [{"id": 50, "name": "空相册", "itemCount": 0, "coverUnitId": 236900, "firstIndex": 0}]
            else:
                rows = ALBUMS
            self.send_json(
                {
                    "success": True,
                    "data": {
                        "list": [
                            {
                                "id": a["id"],
                                "name": a["name"],
                                "item_count": a["itemCount"],
                                "type": "normal",
                                "shared": a.get("shared", False) is True,
                                "additional": {
                                    "thumbnail": {
                                        "unit_id": a["coverUnitId"],
                                        "cache_key": f"{a['coverUnitId']}_cover",
                                        "sm": "ready",
                                        "m": "ready",
                                        "xl": "ready",
                                    }
                                },
                            }
                            for a in rows
                        ]
                    },
                }
            )
            return

        if api == "SYNO.Foto.Search.Filter" and method == "list":
            if sc == "facets-error":
                self.send_json(auth_error(801))
                return
            cameras = FACET_CAMERAS
            if sc == "facets-more":
                cameras = MORE_CAMERAS
            only_cam = parse_json_array(first("camera"))
            only = only_cam[0] if only_cam else 0
            lenses = FACET_LENSES if not only or only == 0 else [l for l in FACET_LENSES if l["cameraId"] == only]
            self.send_json(
                {
                    "success": True,
                    "data": {
                        "general_tag": [TAG],
                        "person": [],
                        "camera": [{k: c[k] for k in ("id", "name")} for c in cameras],
                        "lens": [{k: l[k] for k in ("id", "name")} for l in lenses],
                        "item_type": [{k: t[k] for k in ("id", "name")} for t in FACET_TYPES],
                    },
                }
            )
            return

        if api == "SYNO.Foto.Browse.Timeline":
            if sc == "timeline-slow":
                time.sleep(20)
            if sc == "empty-library":
                self.send_json(timeline_body([]))
                return
            flt = parse_filter(params)
            if narrowed(flt):
                self.send_json(filtered_timeline(flt))
            else:
                self.send_json(timeline_body(BUCKETS))
            return

        if api == "SYNO.Foto.Browse.Item":
            album_raw = first("album_id")
            album_id = None if album_raw == "" or album_raw.startswith("[") else album_raw
            if sc == "timeline-slow" and album_id is None:
                # The first page, not just the month buckets, is still on the wire.
                time.sleep(20)
            passphrase = first("passphrase")
            if sc == "album-open-error" and album_id is not None:
                # A 200 the parser refuses: the error notice, not the "empty" screen
                # the app shows for a refused count.
                self.send_json({"success": True, "data": {"list": "bad"}})
                return
            if album_id is not None and passphrase != "":
                self.send_json({"success": False, "error": {"code": 120, "errors": {"name": "album_id"}}})
                return
            by_pass = None
            if passphrase != "":
                by_pass = next((a for a in ALBUMS if a.get("passphrase") == passphrase), None)
                if by_pass is None:
                    self.send_json(auth_error(610))
                    return
            if album_id is not None or by_pass is not None:
                album = by_pass if album_id is None else next((a for a in ALBUMS if str(a["id"]) == album_id), None)
                if album is not None and album.get("passphrase") is not None and passphrase == "":
                    self.send_json(auth_error(610))
                    return
                if album is None:
                    if method in ("count", "count_with_filter"):
                        self.send_json({"success": True, "data": {"count": 0, "offset": 0}})
                    else:
                        self.send_json({"success": True, "data": {"list": []}})
                    return
                count = album["itemCount"]
                if method in ("count", "count_with_filter"):
                    self.send_json({"success": True, "data": {"count": count, "offset": 0}})
                    return
                if method in ("list", "list_with_filter"):
                    if sc == "album-slow":
                        time.sleep(20)
                    offset = int(first("offset") or 0)
                    limit = int(first("limit") or 120)
                    first_idx = album["firstIndex"]
                    end = min(TOTAL, first_idx + count)
                    from_idx = min(first_idx + offset, end)
                    ids = list(range(from_idx, min(end, from_idx + limit)))
                    self.send_json({"success": True, "data": {"list": [item_row(i) for i in ids]}})
                    return

            flt = parse_filter(params)
            found = [i for i in range(TOTAL) if matches(i, flt)]
            if method in ("count", "count_with_filter"):
                self.send_json({"success": True, "data": {"count": len(found) if narrowed(flt) else TOTAL, "offset": 0}})
                return
            if method == "get_exif":
                ids = parse_json_array(first("id"))
                self.send_json({"success": True, "data": {"list": [{"id": ids[0] if ids else 0, "exif": EXIF_FIELDS}]}})
                return
            if method in ("list", "list_with_filter"):
                offset = int(first("offset") or 0)
                limit = int(first("limit") or 120)
                chosen = found[offset:offset + limit] if narrowed(flt) else list(range(offset, min(TOTAL, offset + limit)))
                if sc in ("offline-after-load", "expired") and STATE["listed_at"] is None:
                    STATE["listed_at"] = time.time()
                    STATE["loaded_once"] = True
                self.send_json({"success": True, "data": {"list": [item_row(i) for i in chosen]}})
                return

        if api == "SYNO.Foto.Search.Search":
            flt = parse_filter(params)
            found = [i for i in range(TOTAL) if matches(i, flt)]
            if method == "count_item":
                self.send_json({"success": True, "data": {"count": len(found)}})
                return
            if method == "list_item":
                offset = int(first("offset") or 0)
                limit = int(first("limit") or 120)
                self.send_json({"success": True, "data": {"list": [item_row(i) for i in found[offset:offset + limit]]}})
                return

        self.send_json(auth_error(403))


def main():
    global THUMBS
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8795)
    parser.add_argument("--scenario", default="normal")
    # A different folder of t0.jpg..t59.jpg, e.g. the promo's real sample photos.
    parser.add_argument("--thumbs", default=None)
    args = parser.parse_args()
    if args.thumbs:
        THUMBS = os.path.abspath(args.thumbs)
    Handler.scenario = args.scenario
    Handler.port = args.port
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"mock DSM on 127.0.0.1:{args.port} ({args.scenario})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
