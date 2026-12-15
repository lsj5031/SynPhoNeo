// thumbnail density: large (real library)
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH, waitTiles } from "./lib";

test("thumbnail density: large (real library)", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:density-large");
  await waitTiles(app);
  await shotPair(app, "34-density-large", () => waitTiles(app), 1000);
}, 300_000);
