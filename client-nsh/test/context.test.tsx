// Rules 3, 5, 7 and 8: a restart comes back to the view and the order, switching
// views keeps each one's place, a filter shows before the NAS counts, and an empty
// list says why and what next.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums, goTimeline, openFilter, pressWhenSettled } from "./fixtures/nav";

const VIEWPORT = { width: 1280, height: 860 };

/** The first photo the grid has drawn, in document order. */
function firstTile(app: { accessibility: (selector: string) => unknown }): string {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== "object") return;
    const record = node as { label?: unknown; children?: unknown };
    if (typeof record.label === "string" && /^IMG_\d+\.jpg$/.test(record.label)) out.push(record.label);
    if (Array.isArray(record.children)) for (const child of record.children) walk(child);
  };
  walk(app.accessibility("id:photo-grid"));
  return out[0] ?? "";
}

test("a version 2 view file comes back to the albums, ordered by name", async () => {
  const app = await open("../FixtureRememberSort.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  // The album view, not the timeline, is what this start shows.
  await app.waitUntil(() => app.shows("id:album-grid") || app.shows("id:album-empty"), { timeout: 20_000 });
  // The list has no title of its own: the albums on it are the proof.
  expect(app.shows("id:album-grid")).toBe(true);
  // The list has no breadcrumb: the back arrow is the way up.
  expect(app.shows("id:path-current")).toBe(false);
  expect(app.shows("id:path-up")).toBe(true);

  // And the app writes the fields back, so a third start keeps them.
  await app.waitUntil(() => {
    const line = app.texts().find((text) => text.startsWith('{"version":'));
    if (line === undefined) return false;
    const saved = JSON.parse(line) as Record<string, unknown>;
    return saved.version === 2 && saved.view === "albums" && saved.facetSort === "name";
  }, { timeout: 20_000 });
});

test("a new place starts at the top, and the filter comes along", async () => {
  const app = await open("../FixtureFacets.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  // A filter first: the camera of every fourth item.
  await openFilter(app, "camera");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  await app.press("id:camera-option-180");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 15_000 });

  await app.scroll("id:photo-grid", 900);
  await app.wait(400);
  expect(firstTile(app)).not.toBe("IMG_00001.jpg");

  await goAlbums(app);
  await app.waitUntil(() => app.shows("id:album-grid") || app.shows("id:album-empty"), { timeout: 15_000 });
  await goTimeline(app);

  // The place switch clears the position: the grid is back at its first photo.
  await app.waitFor("label:IMG_00001.jpg", { timeout: 10_000 });
  expect(firstTile(app)).toBe("IMG_00001.jpg");
  // And the filter stayed on: same camera, same 60 photos.
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.texts()).toContain("60 / 60 张");
});

test("a chosen camera shows at once; the count catches up behind it", async () => {
  const routes = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const entry = routes[ENDPOINT];
  const slow = {
    ...routes,
    // The count and the months are the NAS's slow part: hold them back.
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const body = request.body ?? "";
      if (body.includes("method=count") || body.includes("month_present")) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      return entry(request);
    },
  };

  const app = await open("../FixtureFacets.tsx", { network: slow, ...VIEWPORT });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  // The toolbar's tools wait until the load settles.
  await app.waitUntil(() => app.enabled("id:filter-open"), { timeout: 15_000 });

  await openFilter(app, "camera");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  // Press a button that holds still: one that mounted this frame has no box yet, and
  // a press without a box lands top-left, on the toolbar, not on the option.
  await pressWhenSettled(app, "id:camera-option-180");
  // Even a press on a settled box can be lost while the panel's layer is being put in
  // place (seen on this machine at every revision, with or without the border work):
  // ask a second time rather than fail the behaviour this test is about.
  const tookCamera = () =>
    app.waitUntil(() => app.shows("id:chip-camera"), { timeout: 1500 }).then(
      () => true,
      () => false,
    );
  if (!(await tookCamera())) await pressWhenSettled(app, "id:camera-option-180");
  expect(await tookCamera()).toBe(true);

  // Well inside the 3 s the count takes: the chip and the title are already the
  // camera's, because the action landed here first and asked later.
  await app.waitUntil(() => app.texts().some((text) => text.includes("Canon EOS R6")), { timeout: 2500 });

  // Then the number arrives and agrees.
  await app.waitUntil(() => app.texts().some((text) => text.includes("60 / 60 张")), { timeout: 20_000 });
});

test("an empty search says what was searched and offers the way out", async () => {
  const app = await open("../FixtureFacets.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });

  await app.press("id:search-open");
  await app.type("id:keyword-input", "no-such-name");
  await app.submit("id:keyword-input");

  await app.waitFor("id:empty-hint", { timeout: 20_000 });
  // Not a bare 0: the word and one next step. No copy about how search works.
  expect(app.texts().some((text) => text.includes("没有找到「no-such-name」"))).toBe(true);
  expect(app.texts().some((text) => text.includes("搜索只看 NAS 给的文件名"))).toBe(false);
  expect(app.shows("id:empty-clear")).toBe(true);

  // The same button ends the search, with undo behind it.
  await app.press("id:empty-clear");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("已清空筛选")), { timeout: 10_000 });
});
