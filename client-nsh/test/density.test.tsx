// Density: three tile sizes, and switching keeps the photo you were looking at
// at the top (the view file shows the anchored index).
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };

function savedView(app: { texts: () => string[] }): Record<string, unknown> | null {
  for (const text of app.texts()) {
    if (!text.startsWith('{"version":')) continue;
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

/** The tiles' labels in document order: the first is the top-left photo on screen. */
function tileLabels(node: unknown, out: string[] = []): string[] {
  if (node === null || typeof node !== "object") return out;
  const record = node as { label?: unknown; children?: unknown };
  if (typeof record.label === "string" && /^IMG_\d+\.jpg$/.test(record.label)) out.push(record.label);
  if (Array.isArray(record.children)) for (const child of record.children) tileLabels(child, out);
  return out;
}

test("小 / 中 / 大 change the tile size and keep the top photo", async () => {
  const app = await open("../FixtureRemember.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => savedView(app)?.itemIndex === 40, { timeout: 20_000 });

  // The photo at the top; its tile is the yardstick for both size and anchor.
  const anchor = tileLabels(app.accessibility("id:photo-grid"))[0];
  expect(anchor).toBeDefined();
  const label = `label:${anchor}`;
  const large = app.layout(label);
  expect(large).not.toBe(null);
  if (large !== null) expect(large.height).toBeGreaterThan(200);

  // 小: tiles shrink…
  await app.press("id:density-small");
  await app.waitUntil(() => {
    const tile = app.layout(label);
    return tile !== null && tile.height < 140;
  }, { timeout: 20_000 });
  // …and the photo we were looking at stays in the first row (within one row).
  const grid = app.layout("id:photo-grid");
  const small = app.layout(label);
  expect(grid).not.toBe(null);
  expect(small).not.toBe(null);
  if (grid !== null && small !== null) expect(small.y - grid.y).toBeLessThanOrEqual(small.height + 8);
  await app.waitUntil(() => savedView(app)?.density === "small", { timeout: 20_000 });
  const smallIndex = savedView(app)?.itemIndex;
  expect(typeof smallIndex).toBe("number");
  if (typeof smallIndex === "number") expect(Math.abs(smallIndex - 40)).toBeLessThanOrEqual(9);

  // 中: the default size, and the same photo is still at the top.
  await app.press("id:density-medium");
  await app.waitUntil(() => {
    const tile = app.layout(label);
    return tile !== null && tile.height > 140 && tile.height < 200;
  }, { timeout: 20_000 });
  const medium = app.layout(label);
  const gridAgain = app.layout("id:photo-grid");
  if (gridAgain !== null && medium !== null) expect(medium.y - gridAgain.y).toBeLessThanOrEqual(medium.height + 8);
  await app.waitUntil(() => savedView(app)?.density === "medium", { timeout: 20_000 });
});

test("宽窗口下小 / 中 / 大也给出不同的瓦片尺寸", async () => {
  const app = await open("../FixtureRemember.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp" }),
    width: 1920,
    height: 1080,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  const anchor = tileLabels(app.accessibility("id:photo-grid"))[0];
  expect(anchor).toBeDefined();
  const label = `label:${anchor}`;
  const large = app.layout(label);
  expect(large).not.toBe(null);

  await app.press("id:density-small");
  await app.waitUntil(() => {
    const tile = app.layout(label);
    return tile !== null && large !== null && tile.height < large.height - 40;
  }, { timeout: 20_000 });
  const small = app.layout(label);

  await app.press("id:density-medium");
  await app.waitUntil(() => {
    const tile = app.layout(label);
    return tile !== null && small !== null && large !== null && tile.height > small.height + 20 && tile.height < large.height - 20;
  }, { timeout: 20_000 });
  const medium = app.layout(label);

  expect(small).not.toBe(null);
  expect(medium).not.toBe(null);
  if (small !== null && medium !== null && large !== null) {
    expect(small.height).toBeLessThan(medium.height);
    expect(medium.height).toBeLessThan(large.height);
  }
});
