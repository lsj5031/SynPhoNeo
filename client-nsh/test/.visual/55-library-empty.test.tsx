// 55. An empty library: the one notice, no bare zero.
import { test } from "nsh/test";
import { loginMock, openFixtureWindow, shotPair } from "./lib";

test("an empty library", async () => {
  const app = await openFixtureWindow();
  await loginMock(app);
  await app.waitFor("id:empty-hint", { timeout: 45_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("这个库里还没有照片")), { timeout: 10_000 });
  await app.wait(600);
  await shotPair(app, "55-library-empty", undefined, 500);
}, 120_000);
