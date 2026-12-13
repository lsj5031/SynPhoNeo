// The grid paths: first page, the viewer's keys, and the scroll that asks for the
// next page. FixtureSmall pages 60 at a time so one scroll reaches the threshold.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, listOffsets } from "./fixtures/dsm";
import { viewerSpoken } from "./fixtures/nav";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

test("first page of 120, then the viewer's arrows and Escape", async () => {
  const app = await open("../FixtureApp.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expect(app.texts()).toContain("120 / 20,000 张");
  expect(listOffsets(app.requests())).toEqual([0]);

  // The list request carries the parameters the Web version sends.
  const list = app.requests().find(
    (request) => (request.body ?? "").includes("SYNO.Foto.Browse.Item") && (request.body ?? "").includes("method=list"),
  );
  expect(list?.body).toContain("sort_by=takentime");
  expect(list?.body).toContain("sort_direction=desc");
  expect(list?.body).toContain("limit=120");

  // The line paints the place; the name it carries is the one a reader hears.
  await app.press("label:IMG_00001.jpg");
  await app.waitUntil(() => viewerSpoken(app).includes("1 / 120 · IMG_00001.jpg"));

  await app.keyboard.press("right");
  await app.waitUntil(() => viewerSpoken(app).includes("2 / 120 · IMG_00002.jpg"));

  await app.keyboard.press("left");
  await app.waitUntil(() => viewerSpoken(app).includes("1 / 120 · IMG_00001.jpg"));

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.texts().some((text) => text.includes("Esc 退出")));
  expect(app.texts()).toContain("120 / 20,000 张");
});

test("scrolling to the end of the page asks for the next one", async () => {
  const app = await open("../FixtureSmall.tsx", {
    network: dsmRoutes({ auth: "no-otp" }),
    ...VIEWPORT,
  });

  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expect(app.texts()).toContain("60 / 20,000 张");
  expect(listOffsets(app.requests())).toEqual([0]);

  await app.scroll("id:photo-grid", 1200);

  await app.waitUntil(() => listOffsets(app.requests()).includes(60), { timeout: 10_000 });
  await app.waitUntil(() => app.texts().some((text) => text.includes("120 / 20,000 张")), {
    timeout: 10_000,
  });
  expect(listOffsets(app.requests())).toEqual([0, 60]);
});
