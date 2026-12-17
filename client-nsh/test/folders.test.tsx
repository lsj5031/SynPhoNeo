// The folder view as a user meets it: a tree on the left, one level loaded per
// open, a number per node that is the folder's recursive photo count, and a grid
// that only shows that folder. The stub's folder tree and its recursive
// `folder_filter` follow the real NAS (docs/api-probe.md §9).
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 2200, height: 1300 };
const PASSWORD = "fixture-password";

async function signIn(options: Parameters<typeof dsmRoutes>[0] = {}) {
  const app = await open("../FixtureApp.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total, ...options }),
    ...VIEWPORT,
    // The axis opens on hover: a desktop host is what has a pointer.
    platform: "windows",
  });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

async function openTree(app: Awaited<ReturnType<typeof signIn>>) {
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-panel", { timeout: 10_000 });
  await app.waitFor("id:folder-node-90", { timeout: 10_000 });
  return app;
}

/** The `accessibilityLabel`s of the tiles actually mounted in the grid. */
function gridLabels(app: { accessibility: (selector: string) => unknown }): string[] {
  const out: string[] = [];
  const walk = (record: unknown) => {
    if (record === null || typeof record !== "object") return;
    const node = record as { label?: unknown; children?: unknown };
    if (typeof node.label === "string" && /^IMG_\d{5}\.jpg$/.test(node.label)) out.push(node.label);
    if (Array.isArray(node.children)) for (const child of node.children) walk(child);
  };
  walk(app.accessibility("id:photo-grid"));
  return out;
}

test("the tree says how many photos each folder holds, counted by the NAS", async () => {
  const app = await signIn();
  await openTree(app);

  // /2026 holds all 240 (its three month folders make up the library), and every
  // third photo is in /2026/家庭照片: 80.
  await app.waitUntil(() => app.texts().includes("240"), { timeout: 10_000 });
  await app.waitUntil(() => app.texts().includes("80"), { timeout: 10_000 });

  // Those numbers are the count_with_filter answers for those folder ids — the
  // stub counts recursively, exactly like the NAS.
  const counted = (id: number) =>
    app
      .requests()
      .filter(
        (request) =>
          (request.body ?? "").includes("count_with_filter") &&
          (request.body ?? "").includes(`folder_filter=${encodeURIComponent(JSON.stringify([id]))}`),
      ).length;
  expect(counted(90)).toBeGreaterThan(0);
  expect(counted(101)).toBeGreaterThan(0);
  // 80 for 101 is what the grid itself says once it is selected.
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 10_000 });
});

test("selecting a folder shows only that folder's photos", async () => {
  const app = await signIn();
  await openTree(app);
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 10_000 });

  // The list requests carry the folder; the tree's own counts carry other ids too,
  // so look only at the list.
  const lists = app.requests().filter((request) => (request.body ?? "").includes("list_with_filter"));
  expect(lists.length).toBeGreaterThan(0);
  for (const request of lists) {
    expect(new URLSearchParams(request.body ?? "").get("folder_filter")).toBe(JSON.stringify([101]));
  }

  // Every tile on screen is one the fixture filed in 101: the 1st, 4th, 7th… photo.
  const labels = gridLabels(app);
  expect(labels.length).toBeGreaterThan(5);
  for (const label of labels) {
    const index = Number(label.slice(4, 9)) - 1;
    expect(index % 3).toBe(0);
  }
});

test("a folder and a date range stack, and the count is their intersection", async () => {
  const app = await signIn();
  await openTree(app);
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });

  // The folder first: choosing it puts the tree away by itself. While the tree is open
  // its backdrop covers the axis, so a press there belongs to the tree, not the year.
  await app.press("id:folder-node-101");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 10_000 });
  expect(app.shows("id:folder-panel")).toBe(false);

  // 2023 is the compact fixture's older year: 120 photos, every third in 101.
  // A click on the axis's year stacks that year's range onto the folder. At rest
  // the axis shows the current year, so the pointer opens it first.
  await app.hover("id:timeline-axis");
  await app.press("id:axis-2023");
  await app.waitUntil(() => app.texts().includes("40 / 40 张"), { timeout: 10_000 });

  const counts = app.requests().filter((request) => (request.body ?? "").includes("count_with_filter"));
  const last = counts[counts.length - 1]?.body ?? "";
  expect(last).toContain("time=");
  expect(last).toContain(`folder_filter=${encodeURIComponent(JSON.stringify([101]))}`);

  // The path's list drops the folder and keeps the dates…
  await app.press("id:path-open");
  await app.waitFor("id:path-all", { timeout: 10_000 });
  await app.press("id:path-all");
  await app.waitUntil(() => app.texts().includes("120 / 120 张"), { timeout: 10_000 });
  // …and the date's × drops the last condition. The header counts what is loaded of
  // the whole library, and the grid may already have prefetched the second page, so
  // compare the total, not the loaded part.
  await app.press("id:path-date-clear");
  await app.waitUntil(() => app.texts().some((text) => /^\d+ \/ 240 张$/.test(text)), { timeout: 10_000 });
});

test("an empty folder says so instead of showing a blank grid", async () => {
  const app = await signIn();
  await openTree(app);

  // The empty node is folded behind one disclosure; opened, it says 空 and is pressable.
  await app.waitFor("id:folder-empty-folders", { timeout: 10_000 });
  expect(app.texts()).toContain("空文件夹（1）");
  await app.press("id:folder-empty-folders");
  await app.waitFor("id:folder-node-104", { timeout: 10_000 });
  expect(app.texts()).toContain("空");
  await app.press("id:folder-node-104");
  await app.waitUntil(() => app.texts().includes("0 张"), { timeout: 10_000 });
  // The path names it (the overlay closed itself once the folder was chosen),
  // and the grid's hint says which kind of nothing this is.
  expect(app.texts().some((text) => text.includes("文件夹 › 空文件夹"))).toBe(true);
  expect(app.shows("id:folder-panel")).toBe(false);
  expect(app.count("id:tile")).toBe(0);
});

test("a folder list that fails says why, and the library still works", async () => {
  const app = await signIn({ folderError: true });
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-error", { timeout: 10_000 });
  expect(app.texts().join(" ")).toContain("账号没有权限");
  // The tree failing is not the library failing.
  expect(app.count("id:tile")).toBeGreaterThan(0);
});

test("a restart comes back to the same folder, and remembers a new one", async () => {
  const app = await open("../FixtureFolderView.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
  });

  // The grid is the remembered folder's: 80 of the 240 photos.
  await app.waitFor("id:tile", { timeout: 20_000 });
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("文件夹 › 2026 › 家庭照片"))).toBe(true);

  // The tree opened down to it: /2026 is expanded and the folder is on screen.
  await app.press("id:folder-toggle");
  await app.waitFor("id:folder-node-101", { timeout: 10_000 });
  expect(app.texts().some((text) => text.includes("文件夹 › 2026 › 家庭照片"))).toBe(true);

  // Choosing another folder is written to the view file with its path.
  await app.press("id:folder-node-102");
  await app.waitUntil(() => app.texts().includes("80 / 80 张"), { timeout: 10_000 });
  await app.waitUntil(() => {
    for (const text of app.texts()) {
      if (!text.startsWith('{"version":')) continue;
      try {
        const view = JSON.parse(text) as { filter?: { folderId?: number; folderName?: string } };
        return view.filter?.folderId === 102 && view.filter?.folderName === "/2026/旅行";
      } catch {
        return false;
      }
    }
    return false;
  }, { timeout: 10_000 });
});
