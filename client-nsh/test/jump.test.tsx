// Rule 9: what a person knows is a month or a camera, not an API field. Type
// `2026-11` and the timeline goes there; pick a camera and the title says which
// subset is on screen. Rule 2: the cache and the paths live in 设置.
import { expect, open, test } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes } from "./fixtures/dsm";
import { openFilter } from "./fixtures/nav";
import { monthChoices, parseMonthText } from "../src/jump";

const VIEWPORT = { width: 1280, height: 860 };

async function facetsApp() {
  const app = await open("../FixtureFacets.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total }),
    ...VIEWPORT,
    // The axis opens on hover: a desktop host is what has a pointer.
    platform: "windows",
  });
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("every way a person writes a month is the same month", () => {
  for (const text of ["2024-3", "2024-03", "2024/3", "2024.3", "2024年3月", "2024 3", "2403", "3/2024"]) {
    expect(parseMonthText(text)).toEqual({ kind: "month", year: 2024, month: 3 });
  }
  expect(parseMonthText("2024")).toEqual({ kind: "year", year: 2024 });
  expect(parseMonthText("2024年")).toEqual({ kind: "year", year: 2024 });
  expect(parseMonthText("3")).toEqual({ kind: "monthNumber", month: 3 });
  // 19xx and 20xx are years; any other four digits are a two-digit year and a month.
  expect(parseMonthText("1999")).toEqual({ kind: "year", year: 1999 });
  expect(parseMonthText("202403")).toEqual({ kind: "month", year: 2024, month: 3 });
  expect(parseMonthText("2024-13")).toEqual({ kind: "impossible", year: 2024, month: 13 });
  expect(parseMonthText("十一月")).toEqual({ kind: "invalid" });
  expect(parseMonthText(" ")).toEqual({ kind: "invalid" });
});

const SECTIONS = [
  { key: "2025-2", year: 2025, month: 2, count: 30, label: "2025 年 2 月", offset: 0, unknown: false },
  { key: "2024-12", year: 2024, month: 12, count: 12, label: "2024 年 12 月", offset: 30, unknown: false },
  { key: "2024-3", year: 2024, month: 3, count: 40, label: "2024 年 3 月", offset: 42, unknown: false },
  { key: "2023-11", year: 2023, month: 11, count: 8, label: "2023 年 11 月", offset: 82, unknown: false },
];

test("the list is the months the text names, or the nearest one with photos", () => {
  // A bare 3 is the nearest March, with how far above it is and how many it holds.
  const march = monthChoices("3", SECTIONS, "2025-2");
  expect(march.rows.map((row) => row.label)).toEqual(["2024 年 3 月"]);
  expect(march.rows[0]?.detail).toBe("40 张");

  // A year is its own months, newest first — the same order as the timeline.
  const year = monthChoices("2024", SECTIONS, "2025-2");
  expect(year.rows.map((row) => row.label)).toEqual(["2024 年 12 月", "2024 年 3 月"]);

  // A typed month stays in the list, and every row reads newest first even across a
  // year boundary (the old order alternated around the typed month).
  const exact = monthChoices("2024-03", SECTIONS, "2025-2");
  expect(exact.rows.map((row) => row.label)).toEqual([
    "2025 年 2 月",
    "2024 年 12 月",
    "2024 年 3 月",
    "2023 年 11 月",
  ]);

  // A month that cannot exist is just a month with no photos: the nearest month is
  // the one row, with nothing said about it.
  const impossible = monthChoices("2024-13", SECTIONS, "2025-2");
  expect(impossible.rows.map((row) => row.label)).toEqual(["2024 年 12 月"]);

  // A month far past the library lands on the nearest month that exists.
  const far = monthChoices("2099-13", SECTIONS, "2025-2");
  expect(far.rows.map((row) => row.label)).toEqual(["2025 年 2 月"]);

  // A month that exists names itself first with its plain count; no month is no guess.
  expect(monthChoices("2025-2", SECTIONS, "2025-2").rows[0]?.detail).toBe("30 张");
  expect(monthChoices("十一月", SECTIONS, "2025-2").rows).toEqual([]);
});

test("a typed month is a jump, and a month that is not there goes to the nearest", async () => {
  const app = await facetsApp();

  // The month the grid is showing, read from the sticky bar, then typed as 2024-06.
  const sticky = app.texts().find((text) => /^\d{4} 年 \d+ 月$/.test(text)) ?? "";
  const match = /^(\d{4}) 年 (\d+) 月$/.exec(sticky);
  expect(match).not.toBe(null);
  const typed = `${match?.[1]}-${String(Number(match?.[2])).padStart(2, "0")}`;

  await app.type("id:month-jump", typed);
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes(`已跳到 ${match?.[1]} 年 ${Number(match?.[2])} 月`)), {
    timeout: 10_000,
  });

  // A month that is not here is the nearest month, with no message in front of it;
  // Enter takes that row. The oldest month of this fixture is 2023 年 3 月.
  await app.type("id:month-jump", "1999-01");
  await app.waitUntil(() => app.shows("id:month-choice-0"), { timeout: 10_000 });
  expect(app.texts()).toContain("2023 年 3 月");
  expect(app.texts().some((text) => text.startsWith("没有"))).toBe(false);
  expect(app.count("id:month-note")).toBe(0);
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已跳到 2023 年 3 月")), {
    timeout: 10_000,
  });

  await app.type("id:month-jump", "十一月");
  await app.submit("id:month-jump");
  await app.waitUntil(() => app.texts().some((text) => text.includes("写成 2025-11")), { timeout: 10_000 });
});

test("a jump puts the month's header under the sticky bar, in one frame", async () => {
  const app = await facetsApp();

  // 2023 年 3 月 is the oldest of the fixture's three months.
  await app.type("id:month-jump", "2023-3");
  await app.keyboard.press("enter");
  await app.waitUntil(() => {
    const header = app.layout("id:month-header-2");
    const bar = app.layout("id:sticky-month");
    return header !== null && bar !== null && Math.abs(header.y - (bar.y + bar.height)) <= 0.5;
  }, { timeout: 10_000 });

  const header = app.layout("id:month-header-2");
  const bar = app.layout("id:sticky-month");
  expect(header).not.toBe(null);
  expect(bar).not.toBe(null);
  // The drawn grid puts the header exactly at the bar's bottom edge: no row short.
  expect((header?.y ?? 0) - ((bar?.y ?? 0) + (bar?.height ?? 0))).toBe(0);
  expect(app.accessibility("id:sticky-month")?.name).toBe("2023 年 3 月");
  // Its first photo row is the first row under it, and the rail marks the year.
  const firstTile = app.layout("label:IMG_00121.jpg");
  expect(firstTile).not.toBe(null);
  expect(Math.abs((firstTile?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)))).toBeLessThanOrEqual(0.5);
  await app.hover("id:timeline-axis");
  expect(app.accessibility("id:axis-2023")?.selected).toBe(true);
});

test("a jump that lands empties the month box and keeps the keyboard in it", async () => {
  const app = await facetsApp();

  // 2023 年 3 月 is the oldest month of the fixture: Enter takes it and lands there.
  await app.type("id:month-jump", "2023-3");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已跳到 2023 年 3 月")), {
    timeout: 10_000,
  });

  // The box goes back to its placeholder, so the next month starts clean.
  expect(app.value("id:month-jump")).toBe("");
  // The keyboard is still in it: a key goes straight in, with no press first.
  await app.keyboard.press("2");
  expect(app.value("id:month-jump")).toBe("2");

  // Text that is no month keeps what was typed: nothing was jumped to, nothing cleared.
  await app.keyboard.press("backspace");
  await app.type("id:month-jump", "十一月");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((text) => text.includes("写成 2025-11")), { timeout: 10_000 });
  expect(app.value("id:month-jump")).toBe("十一月");
});

test("the month box selects its month when it takes the focus, and rings it", async () => {
  const app = await facetsApp();

  // The box names the month in view with no ring: nothing there has the keyboard.
  expect(app.value("id:month-jump")).toMatch(/^\d{4}-\d{2}$/);
  expect(app.shows("id:month-focus-ring")).toBe(false);

  // M puts the keyboard in the box, as a press on it does.
  await app.keyboard.press("m");
  expect(app.shows("id:month-focus-ring")).toBe(true);
  // The whole value is selected as the focus arrives: the first key replaces the
  // month instead of adding to it, so no delete is needed before typing the next one.
  await app.keyboard.press("2");
  expect(app.value("id:month-jump")).toBe("2");

  // A jump that lands still ends with an empty box, the keyboard in it and the ring on.
  await app.keyboard.press("escape");
  await app.type("id:month-jump", "2023-3");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已跳到 2023 年 3 月")), { timeout: 10_000 });
  expect(app.value("id:month-jump")).toBe("");
  expect(app.shows("id:month-focus-ring")).toBe(true);
});

test("one line says which subset is on screen: the chip, not a second title", async () => {
  const app = await facetsApp();
  await app.waitUntil(() => app.texts().some((text) => text.includes("全部照片")), { timeout: 10_000 });

  await openFilter(app, "camera");
  await app.waitFor("id:camera-option-180", { timeout: 10_000 });
  await app.press("id:camera-option-180");

  await app.waitUntil(() => app.texts().some((text) => text.includes("60 / 60 张")), { timeout: 15_000 });
  // The subset is named once, by its chip; the count is the only other line.
  expect(app.shows("id:chip-camera")).toBe(true);
  expect(app.texts()).toContain("相机：Canon EOS R6");
  expect(app.shows("id:context-title")).toBe(false);
});

test("设置 holds the cache and the account; the toolbar does not", async () => {
  const app = await facetsApp();
  expect(app.shows("id:cache-clear")).toBe(false);
  expect(app.shows("id:density-small")).toBe(true);

  await app.press("id:settings-open");
  await app.waitFor("id:settings-sheet", { timeout: 10_000 });
  await app.waitFor("id:setting-account-value", { timeout: 10_000 });
  // No info-only rows or raw internal paths.
  expect(app.shows("id:setting-page")).toBe(false);
  expect(app.shows("id:setting-data")).toBe(false);
  expect(app.shows("id:setting-log")).toBe(false);

  // Esc closes the sheet and leaves the grid alone.
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:settings-sheet"), { timeout: 10_000 });
  expect(app.shows("id:photo-grid")).toBe(true);
});
