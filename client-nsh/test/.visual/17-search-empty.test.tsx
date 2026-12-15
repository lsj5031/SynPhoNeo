// 17. Search with a word that matches nothing: one notice, one way out.
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH } from "./lib";

test("a search with no hits says so", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:search-open");
  await app.waitFor("id:keyword-input", { timeout: 15_000 });
  await app.type("id:keyword-input", "zzzz-no-such-file");
  await app.waitFor("id:empty-hint", { timeout: 30_000 });
  await app.wait(600);
  await shotPair(app, "17-search-empty", undefined, 700);
  await app.press("id:empty-clear");
  await app.wait(5600);
  await clearConditions(app);
}, 300_000);
