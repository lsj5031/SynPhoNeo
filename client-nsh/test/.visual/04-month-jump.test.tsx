// 4. The month jump, landed: the box takes a month in any shape a person writes it.
import { test } from "nsh/test";
import { albumAt, clearConditions, openLibrary, shotPair } from "./lib";

test("the month jump, landed", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await shotPair(app, "04-month-jump", () => albumAt(app, "2026-10"), 5200);
}, 300_000);
