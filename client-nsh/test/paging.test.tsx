// The jump to a far month: its page is asked for while the month is typed, the grid
// paints placeholders before the page lands, and the request is for that month's offset
// rather than a walk from the top. Also: the offline line sits under the bar, centred,
// at the window's minimum width.
import { expect, open, test, type App } from "nsh/test";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";

/** Records every list request's offset, and holds it for `delay` ms like a slow NAS. */
function recordPageAsks(network: ReturnType<typeof dsmRoutes>, asks: { offset: number; at: number }[], delay: number) {
  const entry = network[ENDPOINT];
  network[ENDPOINT] = async (request) => {
    const body = request.body ?? "";
    if (body.includes("method=list")) {
      const offset = Number(new URLSearchParams(body).get("offset") ?? 0);
      asks.push({ offset, at: Date.now() });
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return entry(request);
  };
  return network;
}

async function openCache(network: ReturnType<typeof dsmRoutes>): Promise<App> {
  const app = await open("../FixtureCache.tsx", { network, width: 1280, height: 860 });
  await app.waitFor("id:tile-image", { timeout: 30_000 });
  return app;
}

test("typing a far month asks for its page before Enter, and the grid has placeholders", async () => {
  const asks: { offset: number; at: number }[] = [];
  const network = recordPageAsks(dsmRoutes(), asks, 1500);

  const app = await openCache(network);
  asks.length = 0;

  // Type a month about two years back. The month list shows it; no Enter yet.
  await app.type("id:month-jump", "2023-03");
  await app.waitUntil(() => asks.some((ask) => ask.offset > 1000), { timeout: 5_000 });

  // The request is for that month's own offset, not a walk from the top: at most a
  // couple of pages were asked for, not every page between 0 and it.
  const far = asks.filter((ask) => ask.offset > 1000);
  expect(far.length).toBeGreaterThan(0);
  expect(far.length).toBeLessThanOrEqual(2);

  // Enter: the jump lands now, and the grid has its cells (placeholders) while the
  // page is still on the wire.
  const before = new Set(asks.filter((ask) => ask.offset > 1000).map((ask) => ask.offset));
  const enteredAt = Date.now();
  await app.submit("id:month-jump");
  // The page is still on the wire (1500 ms): the grid has its cells, not a blank panel.
  await app.wait(120);
  const cells = app.count("id:tile-placeholder") + app.count("id:tile-loading") + app.count("id:tile-image");
  expect(cells).toBeGreaterThan(0);
  await app.waitUntil(() => app.count("id:tile-image") > 0, { timeout: 10_000 });
  // The page was already asked for while typing: the jump asks for nothing at that
  // offset again, so the press does not start the wait for it.
  expect(asks.filter((ask) => ask.at > enteredAt && before.has(ask.offset)).length).toBe(0);
});

test("the offline line is one centred line under the bar at 960", async () => {
  let failing = false;
  const network = dsmRoutes();
  const entry = network[ENDPOINT];
  network[ENDPOINT] = async (request) => {
    if (failing && (request.body ?? "").includes("method=list")) {
      return { body: { success: false, error: { code: 801 } } };
    }
    return entry(request);
  };

  const app = await open("../FixtureCache.tsx", { network, width: 960, height: 640 });
  await app.setViewport(960, 640);
  await app.waitFor("id:tile-image", { timeout: 30_000 });

  failing = true;
  await app.scroll("id:photo-grid", 6000);
  await app.waitFor("id:offline-banner", { timeout: 15_000 });

  const banner = app.layout("id:offline-banner");
  console.log(`[test] offline-banner ${JSON.stringify(banner)} of 960`);
  expect(banner).not.toBe(null);
  if (banner === null) return;
  // The whole line is inside the window, and its middle is the window's middle.
  expect(banner.x).toBeGreaterThanOrEqual(0);
  expect(banner.x + banner.width).toBeLessThanOrEqual(960.5);
  expect(Math.abs(banner.x + banner.width / 2 - 480)).toBeLessThanOrEqual(1);
  expect(app.shows("id:reconnect")).toBe(true);
});
