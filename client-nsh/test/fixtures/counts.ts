// The "loaded / total 张" count on screen, read the same way everywhere. A fast
// machine can pull the second page before a test looks, so tests wait for the
// total and at least the first page, never for one passing frame's number.
import { expect } from "nsh/test";
import type { open } from "nsh/test";

type App = Awaited<ReturnType<typeof open>>;

/** The loaded / total count on screen, or null when there is none. */
export function countOf(app: App): { loaded: number; total: number } | null {
  for (const text of app.texts()) {
    const match = /^([\d,]+) \/ ([\d,]+) 张$/.exec(text);
    if (match !== null) {
      return {
        loaded: Number((match[1] ?? "0").replace(/,/g, "")),
        total: Number((match[2] ?? "0").replace(/,/g, "")),
      };
    }
  }
  return null;
}

/** Waits until the grid shows `total` items with at least `min` loaded (default one page). */
export async function waitCount(app: App, total: number, min = 120): Promise<void> {
  await app.waitUntil(() => {
    const count = countOf(app);
    return count !== null && count.total === total && count.loaded >= min;
  }, { timeout: 20_000 });
}

/** Waits until the grid shows `total` items and every one of them is loaded. */
export async function waitAllLoaded(app: App, total: number): Promise<void> {
  await app.waitUntil(() => {
    const count = countOf(app);
    return count !== null && count.total === total && count.loaded === total;
  }, { timeout: 20_000 });
}

/** Asserts the grid shows `total` items with at least `min` loaded (default one page). */
export function expectCount(app: App, total: number, min = 120): void {
  const count = countOf(app);
  expect(count).not.toBe(null);
  expect(count?.total).toBe(total);
  expect(count?.loaded ?? 0).toBeGreaterThanOrEqual(min);
}
