// First paint on a cold NAS: the grid must come from the first page of photos,
// not wait for the month buckets (7.5 s on the real NAS, docs/perf.md §10), and a
// slow first row must not freeze the window.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";
import { viewerSpoken } from "./fixtures/nav";
import { instrument } from "./fixtures/network";

const VIEWPORT = { width: 1280, height: 860 };

function monthLabels(app: { texts: () => string[] }) {
  return app.texts().filter((text) => /^\d{4} 年 \d+ 月$/.test(text) || text === "未知日期");
}

test("the grid paints while the NAS is still working out the months", async () => {
  // The months take 3 s; the photos themselves come straight away.
  const network = instrument(dsmRoutes({ auth: "no-otp" }), { timelineMs: 3000 });
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: network.routes,
    platform: "windows",
    ...VIEWPORT,
  });

  // Painted from the first page, with a month bar, while Browse.Timeline is pending.
  await app.waitFor("id:tile", { timeout: 1500 });
  expect(app.count("id:tile")).toBeGreaterThan(10);
  expect(monthLabels(app).length).toBeGreaterThan(0);
  expect(app.shows("id:sticky-month")).toBe(true);

  // And it moves: the grid scrolls and keeps its tiles while the months are pending.
  await app.scroll("id:photo-grid", 400);
  await app.clock!.runFor(200);
  expect(app.count("id:tile")).toBeGreaterThan(10);
  expect(app.shows("id:sticky-month")).toBe(true);

  // Once the months land, the whole axis is there: the provisional view is gone.
  // The axis opens while the pointer is over the grid (or the grid is moving).
  await app.hover("id:photo-grid");
  await app.waitUntil(() => app.shows("id:axis-2017"), { timeout: 10_000 });
  expect(app.count("id:tile")).toBeGreaterThan(10);
});

test("a slow first row does not block the rest of the window", async () => {
  // The first row's tiles (units 900000–900007) are slow, everything else is
  // quick. The stub answers one request at a time, so the delay is per request
  // and 700 ms apiece is 5.6 s for the row — the same shape, test-sized.
  const network = instrument(dsmRoutes({ auth: "no-otp" }), {
    thumbMs: (url) => {
      const match = /[?&]id=(\d+)/.exec(url);
      const unit = match === null ? 0 : Number(match[1]);
      return unit >= 900000 && unit <= 900007 ? 700 : 5;
    },
  });
  const app = await open("../FixtureCache.tsx", { clock: {},
    network: network.routes,
    ...VIEWPORT,
  });

  // The grid is there at once (placeholders for the slow row)…
  await app.waitFor("id:tile", { timeout: 2000 });
  expect(app.count("id:tile")).toBeGreaterThan(10);
  // …and it answers presses: opening a tile that is not in the slow row works now.
  await app.press("label:IMG_00009.jpg");
  await app.waitUntil(() => /\d+ \/ \d+ · IMG_\d+\.jpg/.test(viewerSpoken(app)), {
    timeout: 4000,
  });
  await app.keyboard.press("escape");

  // The slow row arrives when it arrives (its eight slots were the whole budget,
  // which is the point of asking for the visible row first)…
  await app.waitUntil(() => app.count("id:tile-image") >= 8, { timeout: 20_000 });
  // …and then the rest of the screen follows: the slow row delayed, never blocked it.
  await app.waitUntil(() => app.count("id:tile-image") >= 20, { timeout: 20_000 });
}, 60_000);
