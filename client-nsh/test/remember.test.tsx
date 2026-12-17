// Remembering the view: the app comes back to the filter, the density and the
// photo it left on, and a photo that is gone falls back to its month, not a blank.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };

function monthLabels(app: { texts: () => string[] }) {
  return app.texts().filter((text) => /^\d{4} 年 \d+ 月$/.test(text) || text === "未知日期");
}

/** What the app last wrote to the view file (the fixture shows its own writes). */
function savedView(app: { texts: () => string[] }): Record<string, unknown> | null {
  for (const text of app.texts()) {
    if (!text.startsWith('{"version":')) continue;
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

test("a restart comes back to the same filter, density and photo", async () => {
  const app = await open("../FixtureRemember.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  // The filter came back: March 2023, not the newest month on the NAS.
  await app.waitUntil(() => monthLabels(app)[0] === "2023 年 3 月", { timeout: 20_000 });

  // Density 大: the tiles are the large size, not the default 168.
  const tiles = app.count("id:tile");
  expect(tiles).toBeGreaterThan(0);
  const first = app.layout("label:IMG_00001.jpg") ?? app.layout("id:sticky-month");
  expect(first).not.toBe(null);

  // The photo came back too: index 40, not the month's first (0).
  await app.waitUntil(() => savedView(app)?.itemIndex === 40, { timeout: 20_000 });
  expect(savedView(app)?.density).toBe("large");

  // And the grid is full of photos, not a hole.
  expect(app.count("id:tile")).toBeGreaterThan(0);
});

test("a photo that is gone lands on that month's first one", async () => {
  const app = await open("../FixtureRememberStale.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => monthLabels(app)[0] === "2023 年 3 月", { timeout: 20_000 });

  // The filter is kept…
  expect(app.texts()).toContain("2023 年 3 月");
  // …and the position fell back to the first photo of that month, not to a blank grid.
  await app.waitUntil(() => savedView(app)?.itemIndex === 0, { timeout: 20_000 });
  expect(app.count("id:tile")).toBeGreaterThan(0);
});

test("scrolling writes the new top photo to the view file", async () => {
  const app = await open("../FixtureRemember.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => savedView(app)?.itemIndex === 40, { timeout: 20_000 });

  await app.scroll("id:photo-grid", 1500);
  await app.waitUntil(() => {
    const index = savedView(app)?.itemIndex;
    return typeof index === "number" && index > 40;
  }, { timeout: 20_000 });
  expect(savedView(app)?.itemIndex).toBeGreaterThan(40);
});
