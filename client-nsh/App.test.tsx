import { expect, test } from "nsh/test";
import { mapRow, thumbUrl, type PhotoItem } from "./src/synology";

const item: PhotoItem = {
  id: 260945,
  filename: "IMG_0001.HEIC",
  type: "photo",
  takenAt: 1_700_000_000,
  unitId: 260729,
  cacheKey: "260729_1700000000",
  ready: { sm: true, m: true, xl: true },
};

test("thumbnail URL uses the unit id and the session id", () => {
  const url = thumbUrl("http://nas:5000", "SIDVAL", item, "m");
  expect(url.startsWith("http://nas:5000/webapi/entry.cgi?")).toBe(true);
  expect(url.includes("api=SYNO.Foto.Thumbnail")).toBe(true);
  expect(url.includes("id=260729")).toBe(true);
  expect(url.includes("cache_key=260729_1700000000")).toBe(true);
  expect(url.includes("type=unit")).toBe(true);
  expect(url.includes("size=m")).toBe(true);
  expect(url.includes("_sid=SIDVAL")).toBe(true);
});

test("a row maps its thumbnail unit and readiness", () => {
  const mapped = mapRow({
    id: 7,
    filename: "a.jpg",
    type: "photo",
    time: 123,
    additional: { thumbnail: { unit_id: 8, cache_key: "8_1", sm: "ready", m: "ready", xl: "no" } },
  });
  expect(mapped.unitId).toBe(8);
  expect(mapped.cacheKey).toBe("8_1");
  expect(mapped.ready.m).toBe(true);
  expect(mapped.ready.xl).toBe(false);
});
