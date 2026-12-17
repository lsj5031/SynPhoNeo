// 76. A cold start with a saved session and disk caches while the NAS is unreachable:
// the library opens from the cache with its thumbnails, month bar, cached count and
// the offline strip (重连 / 切换账号).
import { test } from "nsh/test";
import { openFixtureWindow, shotPair } from "./lib";

test("the offline library from disk cache", async () => {
  const app = await openFixtureWindow();
  await app.waitFor("id:photo-grid", { timeout: 60_000 });
  await app.waitFor("id:offline-banner", { timeout: 30_000 });
  await app.waitFor("id:reconnect", { timeout: 10_000 });
  await app.waitFor("id:count-prefix", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().includes("缓存"), { timeout: 20_000 });
  await app.waitFor("id:sticky-month", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile-image") > 0, { timeout: 30_000 });
  await app.wait(1500);
  await shotPair(app, "76-offline-start", undefined, 700);
}, 150_000);
