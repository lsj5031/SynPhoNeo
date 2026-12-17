// Seeds the temporary profile for 76: signs in on the normal fixture NAS and waits
// until the view, the offline snapshot and the visible thumbnails are on disk.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow } from "./lib";

test("seed the offline cache", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.waitFor("id:count-label", { timeout: 30_000 });
  await app.waitFor("id:sticky-month", { timeout: 30_000 });
  await app.waitUntil(() => app.count("id:tile-image") >= 18, { timeout: 30_000 });
  await app.wait(2500);
}, 120_000);
