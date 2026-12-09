// Rule 9: what a person knows is a month or a camera, not an API field. Type
// `2026-11` and the timeline goes there; pick a camera and the title says which
// subset is on screen. Rule 2: the cache and the paths live in 设置.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };

async function facetsApp() {
  const app = await open("../FixtureFacets.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("a typed month is a jump, and a month that is not there says so", async () => {
  const app = await facetsApp();

  // The month the grid is showing, read from the sticky bar, then typed as 2024-06.
  const sticky = app.texts().find((text) => /^\d{4} 年 \d+ 月$/.test(text)) ?? "";
  const match = /^(\d{4}) 年 (\d+) 月$/.exec(sticky);
  expect(match).not.toBe(null);
  const typed = `${match?.[1]}-${String(Number(match?.[2])).padStart(2, "0")}`;

  await app.type("id:month-jump", typed);
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes(`已跳到 ${match?.[1]} 年 ${Number(match?.[2])} 月`)), {
    timeout: 10_000,
  });

  await app.type("id:month-jump", "1999-01");
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes("这里没有 1999 年 1 月 的照片")), {
    timeout: 10_000,
  });

  await app.type("id:month-jump", "十一月");
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes("月份写成 2026-11")), { timeout: 10_000 });
});

test("one line says which subset is on screen: the chip, not a second title", async () => {
  const app = await facetsApp();
  await app.waitUntil(() => app.texts().some((text) => text.includes("全部照片")), { timeout: 10_000 });

  await app.press("id:camera-toggle");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  await app.press("id:camera-option-180");

  await app.waitUntil(() => app.texts().some((text) => text.includes("60 / 60 张")), { timeout: 15_000 });
  // The subset is named once, by its chip; the count is the only other line.
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.texts()).toContain("相机：Canon EOS R6");
  expect(app.shows("id:context-title")).toBe(false);
});

test("设置 holds the cache, the paths and the account; the toolbar does not", async () => {
  const app = await facetsApp();
  expect(app.shows("id:cache-clear")).toBe(false);
  expect(app.shows("id:density-small")).toBe(true);

  await app.press("id:settings-open");
  await app.waitFor("id:settings-sheet", { timeout: 10_000 });
  await app.waitFor("id:setting-page-value", { timeout: 10_000 });
  expect(app.shows("id:setting-data-value")).toBe(true);
  expect(app.shows("id:setting-log-value")).toBe(true);

  // Esc closes the sheet and leaves the grid alone.
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:settings-sheet"), { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
});
