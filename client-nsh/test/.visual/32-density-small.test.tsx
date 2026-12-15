// thumbnail density: small (real library)
import { test } from "nsh/test";
import { clearConditions, openLibrary, shotPair, timelineAt, TIMELINE_MONTH, waitTiles } from "./lib";

test("thumbnail density: small (real library)", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await timelineAt(app, TIMELINE_MONTH);
  await app.press("id:density-small");
  await waitTiles(app);
  await shotPair(app, "32-density-small", () => waitTiles(app), 1000);
}, 300_000);
