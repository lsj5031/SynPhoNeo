// 21. A chosen filter: its chip sits beside 筛选 and 清空, and the counts follow.
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH, waitTiles } from "./lib";

test("a chosen type filter shows its chip", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:filter-open");
  await app.waitFor("id:filter-menu", { timeout: 15_000 });
  await app.press("id:filter-menu-type");
  await app.waitFor("id:type-option-0", { timeout: 15_000 });
  await app.press("id:type-option-0");
  await waitTiles(app);
  await shotPair(app, "21-filter-active", () => waitTiles(app), 1000);
  await clearConditions(app);
}, 300_000);
