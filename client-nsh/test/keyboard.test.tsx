// Rule 4: the whole way in without a mouse. The arrows move a ring in the grid,
// Enter opens it, Esc closes exactly one layer, `/` goes to search, Ctrl+K is the
// command palette, `?` the shortcut list, and +/−/0 the lightbox's zoom.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

async function grid() {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("arrows move the ring, Enter opens it, and Esc closes one layer at a time", async () => {
  const app = await grid();

  // One ring, on the first photo, as soon as the grid exists.
  expect(app.count("id:tile-focus-ring")).toBe(1);
  const first = app.layout("id:tile-focus-ring");
  expect(first).not.toBe(null);

  await app.keyboard.press("right");
  await app.waitUntil(() => {
    const ring = app.layout("id:tile-focus-ring");
    return ring !== null && first !== null && ring.x > first.x;
  }, { timeout: 10_000 });
  expect(app.count("id:tile-focus-ring")).toBe(1);

  await app.keyboard.press("down");
  await app.waitUntil(() => {
    const ring = app.layout("id:tile-focus-ring");
    return ring !== null && first !== null && ring.y > first.y;
  }, { timeout: 10_000 });

  await app.keyboard.press("enter");
  await app.waitFor("id:viewer-zoom", { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);

  // Esc: the lightbox, then nothing else (the panel was never open).
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:viewer-zoom"), { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);

  // A panel is the next layer down.
  await openFilter(app, "camera");
  await app.waitFor("id:camera-panel", { timeout: 10_000 });
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:camera-panel"), { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
});

test("/ goes to the search box, and Ctrl+K runs a command from the keyboard", async () => {
  const app = await grid();

  await app.keyboard.press("/");
  await app.waitUntil(() => app.shows("id:search-focused"), { timeout: 10_000 });

  // Ctrl+K: the palette, typed into, chosen with the arrows and Enter.
  await app.keyboard.press("mod+k");
  await app.waitFor("id:command-palette", { timeout: 10_000 });
  // With no matching row, the move and run hints are gone; Esc still closes.
  await app.type("id:command-input", "zzzz");
  await app.waitFor("id:command-empty", { timeout: 10_000 });
  expect(app.shows("id:command-hint-select")).toBe(false);
  expect(app.shows("id:command-hint-enter")).toBe(false);
  expect(app.texts()).toContain("关闭");
  expect(app.texts()).not.toContain("执行");
  await app.clear("id:command-input");
  await app.type("id:command-input", "相册");
  await app.waitFor("id:command-view-albums", { timeout: 10_000 });
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.shows("id:album-grid") || app.shows("id:album-empty") || app.shows("id:album-loading"), {
    timeout: 10_000,
  });
  expect(app.shows("id:photo-grid")).toBe(false);

  // ? is the shortcut list, in the app, not in a document.
  await app.keyboard.press("shift+/");
  await app.waitFor("id:help-sheet", { timeout: 10_000 });
  await app.waitFor("id:shortcut-Ctrl+K", { timeout: 10_000 });
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:help-sheet"), { timeout: 10_000 });
});

test("M goes to the month box and R refetches, from the grid, with no click first", async () => {
  const app = await grid();

  // M puts the keyboard in the month box: the next key pressed is typed there, and
  // the list under it says where Enter will go.
  await app.keyboard.press("m");
  await app.keyboard.press("2");
  await app.waitFor("id:month-list", { timeout: 10_000 });
  expect(app.shows("id:month-choice-0")).toBe(true);
  await app.keyboard.press("escape");
});

test("R asks the NAS again, as the refresh button does", async () => {
  const app = await grid();
  const counts = () => app.requests().filter((request) => (request.body ?? "").includes("count")).length;
  const before = counts();
  await app.keyboard.press("r");
  await app.waitUntil(() => counts() > before, { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
});

test("+ / − / 0 zoom the lightbox and 0 resets it", async () => {
  const app = await grid();
  await app.press("label:IMG_00001.jpg");
  await app.waitFor("id:viewer-zoom", { timeout: 10_000 });
  // 100% is the whole photo, not a value worth a line of its own: the reading shows
  // only once the photo is zoomed.
  expect(app.shows("id:zoom-level")).toBe(false);

  await app.keyboard.press("plus");
  await app.waitUntil(() => app.texts().includes("150%"), { timeout: 10_000 });
  await app.keyboard.press("minus");
  await app.waitUntil(() => !app.shows("id:zoom-level"), { timeout: 10_000 });
  await app.keyboard.press("plus");
  await app.waitUntil(() => app.texts().includes("150%"), { timeout: 10_000 });
  await app.keyboard.press("0");
  await app.waitUntil(() => !app.shows("id:zoom-level"), { timeout: 10_000 });
});
