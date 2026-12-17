// A failed query, placement or album action keeps the previous grid and counts on
// screen, with 重试 to run the intended one again; the grid never goes blank.
import { expect, open, test, type App, type StubResponse } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums, openFilter, pressWhenSettled } from "./fixtures/nav";

const VIEWPORT = { width: 1600, height: 1000 };
const PASSWORD = "fixture-password";

type Request = { url: string; body?: string | null };
type Network = NonNullable<NonNullable<Parameters<typeof open>[1]>["network"]>;

function signedInRoutes(handler: (body: string, request: Request) => StubResponse | undefined): Network {
  const base = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const entry = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: async (request: Request) => {
      const body = request.body ?? "";
      const special = handler(body, request);
      if (special !== undefined) return special;
      return entry(request);
    },
  };
}

async function signIn(network: Network): Promise<App> {
  const app = await open("../FixtureApp.tsx", { network, ...VIEWPORT });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("a failed search keeps the old grid and typed word, and 重试 searches", async () => {
  let failing = true;
  const app = await signIn(
    signedInRoutes((body) => {
      if (failing && body.includes("SYNO.Foto.Search.Search")) {
        return { body: { success: false, error: { code: 801 } } };
      }
      return undefined;
    }),
  );

  await app.press("id:search-open");
  await app.type("id:keyword-input", "IMG_00001");
  await app.submit("id:keyword-input");

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  expect(app.shows("id:retry")).toBe(true);
  // Not a blank grid: the previous rows, count and filter are still here.
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
  expect(app.texts()).toContain("120 / 240 张");
  expect(app.value("id:keyword-input")).toBe("IMG_00001");
  expect(app.shows("id:empty-hint")).toBe(false);

  failing = false;
  await app.press("id:retry");
  await app.waitUntil(() => app.texts().includes("搜索结果"), { timeout: 20_000 });
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 10_000 });
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
});

test("a failed sort restores the date grid and month bar, and 重试 applies the sort", async () => {
  let failing = true;
  const app = await signIn(
    signedInRoutes((body) => {
      const params = new URLSearchParams(body);
      if (
        failing &&
        (params.get("api") === "SYNO.Foto.Browse.Item" || params.get("api") === "SYNO.Foto.Browse.Timeline") &&
        params.get("sort_by") === "filename"
      ) {
        return { body: { success: false, error: { code: 801 } } };
      }
      return undefined;
    }),
  );

  await app.press("id:toolbar-more");
  await app.waitFor("id:more-sort", { timeout: 5000 });
  await app.press("id:more-sort");
  await app.waitFor("id:sort-menu", { timeout: 5000 });
  await app.press("id:sort-option-filename-asc");

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  expect(app.shows("id:retry")).toBe(true);
  // The old date order stays: its month bar, count and first tile are back.
  expect(app.shows("id:sticky-month")).toBe(true);
  expect(app.accessibility("id:sticky-month")?.name).toBe("2024 年 6 月");
  expect(app.texts()).toContain("120 / 240 张");
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);

  failing = false;
  await app.press("id:retry");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => !app.shows("id:sticky-month"), { timeout: 20_000 });
  expect(app.texts()).toContain("120 / 240 张");
});

test("a failed folder switch keeps the timeline, and 重试 opens the folder", async () => {
  let failing = false;
  const app = await signIn(
    signedInRoutes((body) => {
      if (failing && body.includes("folder_filter")) {
        return { body: { success: false, error: { code: 801 } } };
      }
      return undefined;
    }),
  );

  await app.keyboard.press("f");
  await app.waitFor("id:folder-node-101", { timeout: 20_000 });
  failing = true;
  await pressWhenSettled(app, "id:folder-node-101");

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  expect(app.shows("id:retry")).toBe(true);
  // Still on the timeline with its grid and count, not a blank folder.
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
  expect(app.texts()).toContain("120 / 240 张");
  expect(app.texts().some((text) => text.includes("家庭照片"))).toBe(false);

  failing = false;
  await app.press("id:retry");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("家庭照片")), { timeout: 20_000 });
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
});

test("a failed album sort keeps the old album grid and 重试 reorders it", async () => {
  let failing = true;
  const base = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const entry = base[ENDPOINT];
  const network: Network = {
    ...base,
    [ENDPOINT]: async (request: Request) => {
      const body = request.body ?? "";
      if (failing && body.includes("album_id=7") && body.includes("sort_by=filename")) {
        return { body: { success: false, error: { code: 801 } } };
      }
      return entry(request);
    },
  };
  const app = await signIn(network);
  await goAlbums(app);
  await app.waitFor("id:album-7", { timeout: 20_000 });
  await app.press("id:album-7");
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });

  await app.press("id:toolbar-more");
  await app.waitFor("id:more-sort", { timeout: 5000 });
  await app.press("id:more-sort");
  await app.waitFor("id:sort-menu", { timeout: 5000 });
  await app.press("id:sort-option-filename-asc");

  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  expect(app.shows("id:retry")).toBe(true);
  // The old album content stays visible, not a blank album surface.
  expect(app.shows("id:album-photos")).toBe(true);
  expect(app.count("id:tile")).toBeGreaterThan(0);
  expect(app.shows("id:album-photos-error")).toBe(false);

  failing = false;
  await app.press("id:retry");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });
  expect(app.shows("id:album-photos")).toBe(true);
});
