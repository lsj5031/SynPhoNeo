// 22. The tag panel on a library that has tags (taken on the fixture NAS).
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";
import type { App } from "./lib";

async function show(app: App) {
  if (app.shows("id:tag-panel")) return;
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-tags");
  await app.waitFor("id:tag-panel", { timeout: 15_000 });
  await app.wait(500);
}

test("the tag panel", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await show(app);
  await shotPair(app, "22-filter-tags", () => show(app), 400);
}, 300_000);
