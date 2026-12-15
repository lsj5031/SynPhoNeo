// 16. Search with a word that matches: the box replaces the magnifier and the grid
// shows the hits.
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH, waitTiles } from "./lib";

test("search shows the hits", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:search-open");
  await app.waitFor("id:keyword-input", { timeout: 15_000 });
  await app.type("id:keyword-input", "sample_20261024");
  await waitTiles(app);
  await app.wait(1200);
  await shotPair(app, "16-search", () => waitTiles(app), 900);
  await clearConditions(app);
}, 300_000);
