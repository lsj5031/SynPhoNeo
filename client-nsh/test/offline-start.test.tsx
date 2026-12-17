// A valid session starting while the NAS cannot be reached: open the library from the
// caches on disk (view, months, offline pages and thumbnails), not a blocking error
// page. A swept session still asks for the password.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { waitCount } from "./fixtures/counts";

const VIEWPORT = { width: 1600, height: 1000 };

/** The NAS is unreachable at first, and can later sweep the session with code 119. */
function offlineRoutes(control: { offline: boolean; expired?: boolean } = { offline: true }) {
  const base = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const entry = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: (request: { url: string; body?: string | null }) => {
      if (control.offline) return { error: "network unreachable" };
      if (control.expired === true && (request.body ?? "").includes("SYNO.Foto.")) {
        return { body: { success: false, error: { code: 119 } } };
      }
      return entry(request);
    },
  };
}

function barMonth(app: { accessibility: (selector: string) => { name: string } | null }) {
  return app.accessibility("id:sticky-month")?.name ?? "";
}

/** The tiles' labels in document order: the first is the top-left photo on screen. */
function tileLabels(node: unknown, out: string[] = []): string[] {
  if (node === null || typeof node !== "object") return out;
  const record = node as { label?: unknown; children?: unknown };
  if (typeof record.label === "string" && /^IMG_\d+\.jpg$/.test(record.label)) out.push(record.label);
  if (Array.isArray(record.children)) for (const child of record.children) tileLabels(child, out);
  return out;
}

test("a cold start with no NAS opens the cached library, thumbs, months and offline strip", async () => {
  const control = { offline: true };
  const app = await open("../FixtureOfflinePlain.tsx", { clock: {},
    network: offlineRoutes(control),
    ...VIEWPORT,
  });

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  // No blocking error screen: the grid, bar and count are here from disk.
  expect(app.texts().some((text) => text.includes("没能连上 NAS"))).toBe(false);
  expect(app.texts().join(" ")).toContain("离线");
  expect(app.shows("id:reconnect")).toBe(true);
  expect(app.shows("id:offline-switch")).toBe(true);
  expect(app.texts()).toContain("重连");
  expect(app.texts()).toContain("切换账号");

  // The cached count is named as cached, beside the month bar from the cache.
  await app.waitFor("id:count-prefix", { timeout: 10_000 });
  expect(app.texts()).toContain("缓存");
  expect(app.texts()).toContain("120 / 240 张");
  expect(barMonth(app)).toBe("2024 年 6 月");
  expect(app.shows("id:count-label")).toBe(true);

  // Cached thumbnail bytes draw; tiles without bytes keep the loading placeholder.
  await app.waitUntil(() => app.count("id:tile-image") > 0, { timeout: 20_000 });
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
  await app.waitUntil(() => app.count("id:tile-loading") > 0, { timeout: 10_000 });
  // Nothing went to the NAS for photos while offline.
  const photoRequests = app
    .requests()
    .filter((request) => (request.body ?? "").includes("SYNO.Foto.Browse") || request.url.includes("SYNO.Foto.Thumbnail"));
  expect(photoRequests.length).toBe(0);

  // 重连 asks the NAS again; the fresh count loses the cached prefix and the strip goes.
  control.offline = false;
  await app.press("id:reconnect");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => app.texts().includes("已载入"), { timeout: 20_000 });
  await waitCount(app, 240);
  expect(app.texts()).not.toContain("缓存");
});

test("a saved filter, large density and scroll come back from the cache", async () => {
  const app = await open("../FixtureOffline.tsx", { clock: {},
    network: offlineRoutes(),
    ...VIEWPORT,
  });

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  // Saved filter chip and its name from the cached facets, with the cached count.
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.texts().some((text) => text.includes("Canon EOS R6"))).toBe(true);
  expect(app.texts()).toContain("缓存");
  await app.waitFor("id:count-label", { timeout: 10_000 });
  expect(app.texts()).toContain("60 / 60 张");
  expect(barMonth(app)).toBe("2024 年 5 月");

  // Saved density: large tiles (>200 pt), and the saved photo is the top tile.
  await app.waitUntil(() => tileLabels(app.accessibility("id:photo-grid")).length > 0, { timeout: 20_000 });
  const labels = tileLabels(app.accessibility("id:photo-grid"));
  expect(labels[0]).toBe("IMG_00013.jpg");
  const tile = app.layout("label:IMG_00013.jpg");
  expect(tile).not.toBeNull();
  if (tile !== null) expect(tile.height).toBeGreaterThan(200);
});

test("only months.json on disk still gives the cached month bar and placeholders", async () => {
  const app = await open("../FixtureOfflineMonths.tsx", { clock: {},
    network: offlineRoutes(),
    ...VIEWPORT,
  });

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  expect(barMonth(app)).toBe("2024 年 6 月");
  await app.waitFor("id:count-prefix", { timeout: 10_000 });
  expect(app.texts()).toContain("缓存");
  expect(app.texts()).toContain("240 张");
  // No photo bytes were cached: tiles stay placeholders, never invented photos.
  await app.waitUntil(() => app.count("id:tile-placeholder") > 0, { timeout: 10_000 });
  expect(app.count("id:tile-image")).toBe(0);
});

test("an empty cache says plainly that nothing is offline, with a way to reconnect", async () => {
  const app = await open("../FixtureOfflineEmpty.tsx", { clock: {},
    network: offlineRoutes(),
    ...VIEWPORT,
  });

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.waitFor("id:empty-hint", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("离线时没有可显示的照片"))).toBe(true);
  expect(app.texts().some((text) => text.includes("还没有缓存"))).toBe(true);
  expect(app.shows("id:empty-reconnect")).toBe(true);
  expect(app.shows("id:reconnect")).toBe(true);
  expect(app.shows("id:offline-switch")).toBe(true);
});

test("a scheduled offline save does not crash after the session ends and re-login opens", async () => {
  const control = { offline: true, expired: false };
  const app = await open("../FixtureOfflinePlain.tsx", { clock: {},
    network: offlineRoutes(control),
    ...VIEWPORT,
  });
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.waitFor("id:tile-image", { timeout: 20_000 });

  control.offline = false;
  await app.press("id:reconnect");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  // Changing the view schedules the offline save 350 ms later; the session ends
  // before that timer fires, so the save runs while the library is hidden.
  await app.press("id:density-large");
  control.expired = true;
  await app.keyboard.press("r");
  await app.waitFor("id:relogin-banner", { timeout: 20_000 });
  await app.press("id:relogin-open");
  await app.waitFor("id:switch-url", { timeout: 15_000 });
  await app.clock!.runFor(800);
  expect(app.shows("id:switch-url")).toBe(true);
  expect(app.texts()).toContain("重新登录");
});

test("a swept session still asks for the password, even with caches on disk", async () => {
  const app = await open("../FixtureOfflinePlain.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", expire: true }),
    ...VIEWPORT,
  });

  await app.waitFor("id:switch-url", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("登录已过期"))).toBe(true);
  expect(app.texts().some((text) => text.includes("没能连上 NAS"))).toBe(false);
  expect(app.shows("id:offline-banner")).toBe(false);
  expect(app.shows("id:count-label")).toBe(false);
  expect(app.value("id:switch-account-input")).toBe("fixture");
});
