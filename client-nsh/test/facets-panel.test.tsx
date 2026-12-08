// The panel on a second start: the options and their counts are already on this
// machine, so they are on screen before the NAS answers — and here the NAS never can
// answer, because every `count_with_filter` is refused.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";

test("a saved snapshot fills the panel when the NAS's own counts fail", async () => {
  const routes = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const entry = routes[ENDPOINT];
  const network = {
    ...routes,
    [ENDPOINT]: (request: { url: string; body?: string | null }) =>
      (request.body ?? "").includes("count_with_filter") ? { status: 500, body: "no counts" } : entry(request),
  };

  const app = await open("../FixtureFacets.tsx", { network, width: 1600, height: 1000 });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 30_000 });

  await app.press("id:camera-toggle");
  await app.waitFor("id:camera-panel", { timeout: 10_000 });

  // No count request could have supplied these numbers: they came off the disk.
  await app.waitUntil(() => app.texts().includes("Canon EOS R6 · 60"), { timeout: 10_000 });
  expect(app.texts()).toContain("X-T5 · 40");
  expect(app.texts()).toContain("Pixel 5 · 0");
  // And it says how old the list is, instead of pretending it is live.
  expect(app.texts().some((text) => /^清单 .+/.test(text))).toBe(true);

  // The lens panel reads the same snapshot.
  await app.press("id:lens-toggle");
  await app.waitFor("id:lens-panel", { timeout: 10_000 });
  await app.waitUntil(() => app.texts().includes("RF 24-70mm · 60"), { timeout: 10_000 });
  expect(app.texts()).toContain("XF 23mm · 40");
});

test("the search box and the order live in the panel, and the chosen one stays pinned", async () => {
  const app = await open("../FixtureFacets.tsx", {
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    width: 1600,
    height: 1000,
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 30_000 });

  await app.press("id:camera-toggle");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });

  // By name: EOS R6 first.
  await app.press("id:facet-sort-name");
  await app.press("id:camera-option-180");
  await app.waitUntil(() => app.texts().some((text) => text.includes("60 / 60 张")), { timeout: 15_000 });

  // Chosen: pinned above the list, still there, and one press on its chip clears it.
  await app.press("id:camera-toggle");
  await app.waitFor("id:facet-picked", { timeout: 10_000 });
  expect(app.shows("id:camera-option-180")).toBe(true);
  await app.press("id:chip-camera");
  await app.waitUntil(() => app.texts().some((text) => text.includes("120 / 240 张")), { timeout: 15_000 });

  // The search box narrows the list: only the Pixel matches, the others go.
  await app.press("id:camera-toggle");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  await app.type("id:facet-search", "pixel");
  await app.waitUntil(() => app.shows("id:camera-option-179"), { timeout: 10_000 });
  expect(app.shows("id:camera-option-180")).toBe(false);
});
