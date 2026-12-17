// The timeline as a user meets it: sticky month, scrolling to the end and back,
// and the axis jump. The layout model is covered by test/timeline-model.test.tsx.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";
import { expectCount } from "./fixtures/counts";

const VIEWPORT = { width: 2600, height: 1400 };
const PASSWORD = "fixture-password";

function monthLabels(app: { texts: () => string[] }) {
  return app.texts().filter((text) => /^\d{4} 年 \d+ 月$/.test(text) || text === "未知日期");
}

/** The month the pinned bar names, read from the bar itself, not from the texts. */
function barMonth(app: { accessibility: (selector: string) => { name: string } | null }) {
  return app.accessibility("id:sticky-month")?.name ?? "";
}

async function signIn(buckets?: readonly { year: number; month: number; count: number }[], total?: number) {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets: buckets ?? compact.months, total: total ?? compact.total }),
    ...VIEWPORT,
    // The axis opens on hover: a desktop host is what has a pointer.
    platform: "windows",
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("the sticky header names the month, and changes when one is crossed", async () => {
  const app = await signIn();
  expect(barMonth(app)).toBe("2024 年 6 月");
  // The boundary under the bar carries that same name, so a month never starts as a
  // band with no header of its own.
  expect(monthLabels(app)[0]).toBe("2024 年 6 月");

  await app.scroll("id:photo-grid", 2400);
  await app.waitUntil(() => barMonth(app) !== "2024 年 6 月", { timeout: 15_000 });
  // The bar names a month that is drawn on screen: its own boundary header, or the
  // month the window starts inside.
  expect(monthLabels(app).length).toBeGreaterThan(0);
  expect(barMonth(app)).toMatch(/^\d{4} 年 \d+ 月$/);
});

test("the pointer anywhere in the grid opens the year rail, as in an album", async () => {
  const app = await signIn();

  // At rest the rail is the current year's own line: no year is drawn, and the line
  // is a visible mark (not an empty rail).
  await app.waitUntil(() => app.shows("id:timeline-axis"), { timeout: 10_000 });
  expect(app.shows("id:axis-2024")).toBe(false);
  const mark = app.layout("id:timeline-axis-year-line");
  expect(mark).not.toBeNull();
  expect(mark!.height).toBeGreaterThan(4);

  // The pointer over the photos, not over the rail: the whole grid opens it, which is
  // the rule the album grid already follows.
  await app.hover("label:IMG_00001.jpg");
  await app.waitUntil(() => app.shows("id:axis-2024"), { timeout: 5_000 });
  // The years take the room the line had: the rail keeps its 56 points.
  expect(app.layout("id:timeline-axis")?.width).toBe(56);

  // Off the grid it folds back to the line.
  await app.hover("id:main-toolbar");
  await app.waitUntil(() => !app.shows("id:axis-2024"), { timeout: 5_000 });
});

test("the current-year mark is visible at the initial position with photos", async () => {
  const app = await signIn();

  // At the top, before any scroll: the rail names the top section's year and draws
  // its own visible mark there.
  expect(barMonth(app)).toBe("2024 年 6 月");
  await app.waitUntil(() => app.shows("id:timeline-axis"), { timeout: 10_000 });
  await app.waitUntil(() => app.shows("id:timeline-axis-year-line"), { timeout: 10_000 });
  expect(app.accessibility("id:timeline-axis")?.label).toContain("2024");
  const rail = app.layout("id:timeline-axis");
  const mark = app.layout("id:timeline-axis-year-line");
  expect(rail).not.toBeNull();
  expect(mark).not.toBeNull();
  if (rail !== null && mark !== null) {
    expect(mark.height).toBeGreaterThan(4);
    expect(mark.y).toBeGreaterThanOrEqual(rail.y);
    expect(mark.y).toBeLessThan(rail.y + rail.height);
  }
});

test("an empty library shows no empty year rail", async () => {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets: [], total: 0 }),
    ...VIEWPORT,
    platform: "windows",
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("id:empty-hint", { timeout: 20_000 });
  // Nothing to put on the axis: the rail and its borders are gone, only the 56 pt
  // alignment place stays so the grid edge does not jump.
  expect(app.shows("id:timeline-axis")).toBe(false);
});

test("to the end and back to the top leaves no blank stretch", async () => {
  const app = await signIn();

  await app.scroll("id:photo-grid", 6000);
  await app.waitUntil(() => barMonth(app) === "2023 年 3 月", { timeout: 20_000 });

  await app.scroll("id:photo-grid", -6000);
  await app.waitUntil(() => barMonth(app) === "2024 年 6 月", { timeout: 20_000 });
  // Back at the top: the first photo is there again, not a hole.
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
}, 90_000);

test("dragging the axis to 2023 lands on 2023's first photo", async () => {
  const app = await signIn();

  // At rest the axis shows the current year: the pointer opens the years to drag.
  await app.hover("id:timeline-axis");
  const segment = app.layout("id:axis-2023");
  expect(segment).not.toBe(null);
  const up = segment === null ? 1 : Math.max(1, segment.height / 2 - 1);
  await app.drag("id:axis-2023", { y: -up });
  await app.waitUntil(() => barMonth(app) === "2023 年 3 月", { timeout: 15_000 });
  // The 2023 section starts at item 120, so IMG_00121 is the first photo there.
  expect(app.shows("label:IMG_00121.jpg")).toBe(true);

  // …and it is at the top, within one row (a row is one tile tall: 244 pt here).
  const grid = app.layout("id:photo-grid");
  const landing = app.layout("label:IMG_00121.jpg");
  expect(grid).not.toBe(null);
  expect(landing).not.toBe(null);
  if (grid !== null && landing !== null) expect(landing.y - grid.y).toBeLessThanOrEqual(244);
});

test("the real 20,067 list reaches its end and comes back without a hole", async () => {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", total: 20067 }),
    ...VIEWPORT,
    platform: "windows",
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  // 2017 is the oldest year: drag its segment to the top, so the release lands on
  // its first month and the list jumps to that month's first photo (19,768).
  await app.hover("id:timeline-axis");
  const segment = app.layout("id:axis-2017");
  expect(segment).not.toBe(null);
  const up = segment === null ? 1 : Math.max(1, segment.height / 2 - 1);
  await app.drag("id:axis-2017", { y: -up });
  await app.waitUntil(() => app.shows("label:IMG_19768.jpg"), { timeout: 20_000 });

  // The last screen of 20,067 photos: the very last one is there, not a hole.
  await app.scroll("id:photo-grid", 8500);
  await app.waitUntil(() => app.shows("label:IMG_20067.jpg"), { timeout: 30_000 });
  // The last screen still belongs to 2017, and the bar names the month it is in.
  expect(barMonth(app)).toMatch(/^2017 年 /);

  // A screen up still draws photos: no blank stretch behind the end.
  await app.scroll("id:photo-grid", -1500);
  expect(app.count("id:tile")).toBeGreaterThan(10);

  // And the axis back to the newest month leaves no blank screen behind.
  await app.hover("id:timeline-axis");
  const newest = app.layout("id:axis-2026");
  expect(newest).not.toBe(null);
  await app.drag("id:axis-2026", { y: -(newest === null ? 1 : Math.max(1, newest.height / 2 - 1)) });
  await app.waitUntil(() => app.shows("label:IMG_00001.jpg"), { timeout: 20_000 });
  expect(barMonth(app)).toBe("2026 年 8 月");
}, 120_000);

test("the real 20,067 distribution builds and opens on its newest month", async () => {
  // No buckets given: dsmRoutes answers with test/fixtures/timeline-buckets.json,
  // the distribution captured from the real NAS.
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", total: 20067 }),
    ...VIEWPORT,
    platform: "windows",
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expectCount(app, 20_067);
  expect(barMonth(app)).toBe("2026 年 8 月");
  // The newest month's own header is under the bar: one name, drawn twice on purpose.
  expect(monthLabels(app)).toEqual(["2026 年 8 月", "2026 年 8 月"]);
});
