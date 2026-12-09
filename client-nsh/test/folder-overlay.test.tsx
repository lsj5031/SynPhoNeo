// The folder tree floats over the grid (specs/synphoneo-ui.md, rule 3): opening it
// must not move a single tile, because it is out of the row rather than beside it.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 2200, height: 1300 };
const PASSWORD = "fixture-password";

async function signIn() {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("the folder overlay leaves every tile where it was", async () => {
  const app = await signIn();

  // The yardsticks: the grid's own box, the first tile, and the one after it (the
  // second tile's x says how wide a column is, so it also counts the columns).
  const gridBefore = app.layout("id:photo-grid");
  const firstBefore = app.layout("label:IMG_00001.jpg");
  const secondBefore = app.layout("label:IMG_00002.jpg");
  expect(gridBefore).not.toBe(null);
  expect(firstBefore).not.toBe(null);
  expect(secondBefore).not.toBe(null);

  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });

  const gridAfter = app.layout("id:photo-grid");
  const firstAfter = app.layout("label:IMG_00001.jpg");
  const secondAfter = app.layout("label:IMG_00002.jpg");
  // Same width, same column, same first row: the overlay took nothing from the grid.
  expect(gridAfter).toEqual(gridBefore);
  expect(firstAfter).toEqual(firstBefore);
  expect(secondAfter).toEqual(secondBefore);
});

test("outside, Esc and picking a folder put it away; a press inside does not", async () => {
  const app = await signIn();
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });

  // Inside the overlay: nothing closes (the chevron expands a node and stays).
  await app.press("id:folder-toggle-90");
  expect(app.shows("id:folder-panel")).toBe(true);

  // The backdrop is the rest of the grid: a press there puts it away.
  expect(app.shows("id:folder-backdrop")).toBe(true);
  await app.press("id:folder-backdrop");
  await app.waitUntil(() => !app.shows("id:folder-panel"), { timeout: 10_000 });

  // The keyboard opens it too (f), and Esc is what closes it.
  await app.keyboard.press("f");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:folder-panel"), { timeout: 10_000 });

  // Choosing a folder takes the tree away with it: the photos are what was asked for.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });
  await app.press("id:folder-node-90");
  await app.waitUntil(() => !app.shows("id:folder-panel"), { timeout: 10_000 });
  await app.waitFor("id:path-current", { timeout: 10_000 });
});
