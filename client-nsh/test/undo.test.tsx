// Rule 6: a costly action is undone, not confirmed. Clearing the filter and
// signing out both land a toast with 撤销, and five seconds of it are enough.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";

const VIEWPORT = { width: 1280, height: 860 };

test("清空筛选 says what it did and 撤销 brings the camera back", async () => {
  const app = await open("../FixtureFacets.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  await openFilter(app, "camera");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  await app.press("id:camera-option-180");
  await app.waitUntil(() => app.texts().some((text) => text.includes("60 / 60 张")), { timeout: 15_000 });
  expect(app.shows("id:chip-camera")).toBe(true);

  // The camera is the one condition, so its chip × clears it (清空 is not a second ×).
  await app.press("id:chip-camera");
  // No 确定吗 dialog: the filter goes, and a line at the bottom offers the way back.
  await app.waitUntil(() => app.texts().some((text) => text.includes("已清空筛选")), { timeout: 10_000 });
  await app.waitUntil(() => !app.shows("id:chip-camera"), { timeout: 10_000 });

  await app.press("id:toast-undo");
  await app.waitUntil(() => app.shows("id:chip-camera"), { timeout: 15_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("60 / 60 张")), { timeout: 15_000 });
});

test("切换账号 is undoable: the session is only ended when the toast goes", async () => {
  const app = await open("../FixtureFacets.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  await app.press("id:switch-account");
  await app.waitFor("id:password-input", { timeout: 10_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("已退出当前账号")), { timeout: 5_000 });

  await app.press("id:toast-undo");
  await app.waitUntil(() => app.shows("id:photo-grid"), { timeout: 15_000 });
  expect(app.shows("id:password-input")).toBe(false);
});
