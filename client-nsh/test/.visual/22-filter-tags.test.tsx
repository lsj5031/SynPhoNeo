// 22. The tag panel, when the library has tags.
import { test } from "nsh/test";
import { clearConditions, escape, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";

test("the tag panel", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  if (!app.shows("id:filter-menu-tags")) {
    await app.press("id:filter-open");
    console.log("[visual] this library has no tags; 22-filter-tags not taken");
    return;
  }
  await app.press("id:filter-menu-tags");
  await app.waitFor("id:tag-panel", { timeout: 15_000 });
  await app.wait(800);
  await shotPair(app, "22-filter-tags", undefined, 600);
  await escape(app);
  await app.wait(500);
}, 300_000);
