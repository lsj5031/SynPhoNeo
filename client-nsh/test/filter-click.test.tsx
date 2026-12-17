// A filter click always lands: at once, only the last one wins, and a failure says so.
//
// The report this covers: "in the timeline, pressing a filter chip sometimes does
// nothing". Two causes are possible — the click is swallowed or coalesced away, or
// the request went out and the screen kept the old grid with no sign of it. The
// client now says `[filter] click …`, then `[filter] req …` / `[filter] done …` /
// `[filter] fail …` for every one of them, so a log says which of the two it was;
// and these tests hold the three promises: instant, last-wins, visible failure.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { openFilter, pressWhenSettled } from "./fixtures/nav";

const VIEWPORT = { width: 1600, height: 1000 };

async function signIn(network: ReturnType<typeof dsmRoutes>) {
  const app = await open("../FixtureApp.tsx", { network, ...VIEWPORT });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", "fixture-password");
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

async function pickCamera(app: Awaited<ReturnType<typeof signIn>>, id = 180) {
  await openFilter(app, "camera");
  await app.waitFor(`id:camera-option-${id}`, { timeout: 10_000 });
  // A node that mounted this frame has no box yet, and the cached counts can still
  // reorder the row: press it only once its box holds still.
  await pressWhenSettled(app, `id:camera-option-${id}`);
}

const routes = () => dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });

test("a click shows at once: the chip is on before the NAS answers", async () => {
  const app = await signIn(routes());

  await pickCamera(app);
  // No wait: the press resolved on the render that already has the chip.
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.texts().some((text) => text.includes("Canon EOS R6"))).toBe(true);
  // And the grid says it is working, not that nothing happened.
  expect(app.shows("id:count-label")).toBe(true);

  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
});

test("two chips in a row: the last one wins", async () => {
  const app = await signIn(routes());

  // A camera and a month of the timeline: two conditions, in two places.
  await pickCamera(app);
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  await app.press("id:sticky-month");
  await app.waitUntil(() => app.shows("id:path-date-clear"), { timeout: 20_000 });
  await app.waitUntil(() => app.texts().includes("15 / 15 张"), { timeout: 20_000 });

  // Two actions in a row: each is taken, and the second is not dropped by the first.
  await app.press("id:path-date-clear");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  await app.press("id:chip-camera");

  await app.waitUntil(() => app.texts().includes("120 / 240 张"), { timeout: 20_000 });
  expect(app.shows("id:chip-camera")).toBe(false);
  expect(app.shows("id:chip-date")).toBe(false);
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
});

test("a request that fails says why, keeps the filter, and can be retried", async () => {
  const base = routes();
  const entry = base[ENDPOINT];
  let failing = true;
  const network = {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const body = request.body ?? "";
      if (failing && body.includes("camera=")) return { body: { success: false, error: { code: 801 } } };
      return entry(request);
    },
  };

  const app = await signIn(network);
  await pickCamera(app);

  // Never silent: the failure strip says why and offers 重试, not a blank grid.
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  expect(app.texts().join(" ")).toContain("离线");
  expect(app.shows("id:retry")).toBe(true);
  expect(app.texts()).toContain("重试");
  // The previous filter and its grid are back, with the old count.
  expect(app.shows("id:chip-camera")).toBe(false);
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
  expect(app.texts()).toContain("120 / 240 张");
  expect(app.texts()).toContain("已载入");

  // 重试 applies the intended query once the NAS answers.
  failing = false;
  await app.press("id:retry");
  await app.waitUntil(() => app.texts().includes("60 / 60 张"), { timeout: 20_000 });
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 10_000 });
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.texts().some((text) => text.includes("Canon EOS R6"))).toBe(true);
});
