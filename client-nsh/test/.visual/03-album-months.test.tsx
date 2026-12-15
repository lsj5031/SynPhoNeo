// 3. One album, grouped by month: the header stays under the toolbar, the next
// month starts below it.
import { test } from "nsh/test";
import { albumAt, clearConditions, openLibrary, shotPair } from "./lib";

test("an album, grouped by month", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await shotPair(app, "03-album-months", () => albumAt(app, "2026-12"), 5200);
}, 300_000);
