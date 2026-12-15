// 56. The first timeline page on its way: the loading line in the middle.
import { test } from "nsh/test";
import { loginMock, NARROW, NORMAL, openFixtureWindow, SHOTS } from "./lib";

test("the timeline while loading", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:timeline-loading", { timeout: 15_000 });
  await app.wait(250);
  await app.screenshot(`${SHOTS}/56-timeline-loading.png`);
  console.log(`[visual] ${SHOTS}/56-timeline-loading.png`);
  await app.setViewport(NARROW.width, NARROW.height);
  await app.wait(350);
  await app.screenshot(`${SHOTS}/56-timeline-loading-narrow.png`);
  console.log(`[visual] ${SHOTS}/56-timeline-loading-narrow.png`);
  await app.setViewport(NORMAL.width, NORMAL.height);
}, 120_000);
