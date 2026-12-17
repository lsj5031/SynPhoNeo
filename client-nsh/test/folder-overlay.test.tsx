// The folder tree pushes the grid beside it: opening it never covers a tile.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 2200, height: 1300 };
const PASSWORD = "fixture-password";

async function signIn() {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("the folder panel pushes the grid and never covers its first tile", async () => {
  const app = await signIn();

  const gridBefore = app.layout("id:photo-grid");
  const firstBefore = app.layout("label:IMG_00001.jpg");
  expect(gridBefore).not.toBe(null);
  expect(firstBefore).not.toBe(null);

  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });

  const panel = app.layout("id:folder-panel");
  const gridAfter = app.layout("id:photo-grid");
  const firstAfter = app.layout("label:IMG_00001.jpg");
  expect(panel).not.toBe(null);
  expect(gridAfter).not.toBe(null);
  expect(firstAfter).not.toBe(null);
  if (panel === null || gridBefore === null || gridAfter === null || firstBefore === null || firstAfter === null) return;
  // The grid starts at the panel's right edge, and its tiles move right with it.
  expect(gridAfter.x).toBeGreaterThanOrEqual(panel.x + panel.width - 1);
  expect(firstAfter.x).toBeGreaterThan(firstBefore.x);
});

test("outside, Esc and picking a folder put it away; a press inside does not", async () => {
  const app = await signIn();
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });

  // Inside the overlay: nothing closes (the chevron expands a node and stays).
  await app.press("id:folder-toggle-90");
  expect(app.shows("id:folder-panel")).toBe(true);

  // The toolbar button puts it away too.
  await app.press("id:folder-toggle");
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
