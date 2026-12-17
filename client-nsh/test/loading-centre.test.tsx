// A loading line sits in the middle of the box it lays over, not at one side of it:
// its middle is the pane's middle, on both axes, whatever is beside it. Measured
// from where layout put it, not from the style numbers the app set.
import { expect, open, test } from "nsh/test";

test("a loading line is centred in the pane it lays over", async () => {
  const app = await open("../FixtureLoading.tsx", { clock: {}, width: 1200, height: 800 });
  await app.waitFor("id:pane-loading", { timeout: 10_000 });

  const pane = app.layout("id:pane");
  const line = app.layout("text:正在读相册…");
  expect(pane).not.toBeNull();
  expect(line).not.toBeNull();

  // The middle of the line is the middle of the pane, give or take a pixel.
  expect(Math.abs(pane!.x + pane!.width / 2 - (line!.x + line!.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(pane!.y + pane!.height / 2 - (line!.y + line!.height / 2))).toBeLessThanOrEqual(1);
  // And it is inside that pane, not beside it.
  expect(line!.x).toBeGreaterThanOrEqual(pane!.x);
  expect(line!.x + line!.width).toBeLessThanOrEqual(pane!.x + pane!.width);
  expect(line!.y).toBeGreaterThanOrEqual(pane!.y);
  expect(line!.y + line!.height).toBeLessThanOrEqual(pane!.y + pane!.height);
});
