// 78. The timeline in the dark appearance, following the system's colour scheme.
// The fixture NAS supplies the library so the picture needs no live session.
import { test } from "nsh/test";
import { enterMockLibrary, openFixtureWindow, shotPair } from "./lib";

test("the timeline in dark mode", async () => {
  const app = await openFixtureWindow();
  await enterMockLibrary(app);
  await app.setColorScheme("dark");
  await app.wait(700);
  await shotPair(app, "78-dark-timeline", undefined, 800);
  await app.setColorScheme("light");
}, 180_000);
