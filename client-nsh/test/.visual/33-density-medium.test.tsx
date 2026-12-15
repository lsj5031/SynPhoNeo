// thumbnail density: medium (real library)
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH, waitTiles } from "./lib";

test("thumbnail density: medium (real library)", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:density-medium");
  await waitTiles(app);
  await shotPair(app, "33-density-medium", () => waitTiles(app), 1000);
}, 300_000);
