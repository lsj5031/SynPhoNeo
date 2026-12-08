// 相册: what the NAS reports, and what this DSM cannot do.
//
// Probed 2026-12-08 (docs/api-probe.md §11): `Browse.Album list` answers with the
// albums — a name, the NAS's own `item_count` and a cover thumbnail — and no method
// lists an album's photos (`Album list_item` → 103 at every version; `Browse.Item`
// silently ignores `album_id` / `album` / `album_filter`). The view therefore lists
// the albums and says so, instead of drawing an empty grid over a dead end.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { ALBUMS, dsmRoutes } from "./fixtures/dsm";

async function signIn() {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    width: 1600,
    height: 1000,
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", "fixture-password");
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("the 相册 view lists every album with its count and its cover", async () => {
  const app = await signIn();

  await app.press("id:view-albums");
  await app.waitFor("id:album-grid", { timeout: 10_000 });

  for (const album of ALBUMS) {
    await app.waitUntil(() => app.texts().includes(album.name), { timeout: 10_000 });
    expect(app.shows(`id:album-cover-${album.id}`)).toBe(true);
    expect(app.shows(`id:album-${album.id}`)).toBe(true);
  }
  // The counts are the NAS's own `item_count`, not something counted here.
  expect(app.texts()).toContain("199 张");
  expect(app.texts()).toContain("779 张");

  // The timeline comes back, and with it the grid.
  await app.press("id:view-timeline");
  await app.waitFor("id:photo-grid", { timeout: 10_000 });
  expect(app.shows("id:album-grid")).toBe(false);
});

test("an album opens on what it holds, and on the honest reason there is no grid", async () => {
  const app = await signIn();

  await app.press("id:view-albums");
  await app.waitFor(`id:album-${ALBUMS[0].id}`, { timeout: 10_000 });
  await app.press(`id:album-${ALBUMS[0].id}`);

  await app.waitFor("id:album-note", { timeout: 10_000 });
  expect(app.texts()).toContain(ALBUMS[0].name);
  expect(app.texts()).toContain("199 张");
  // The sentence names the probe's finding, not a guess.
  expect(app.texts().some((text) => text.includes("Album list_item 返回 103"))).toBe(true);

  // The way out of a dead end: the NAS's own web UI.
  await app.press("id:album-web");
  const opened = app.openedUrls();
  expect(opened).toHaveLength(1);
  expect(opened[0]).toContain("/photo/");

  await app.press("id:album-back");
  await app.waitFor("id:album-grid", { timeout: 10_000 });
});
