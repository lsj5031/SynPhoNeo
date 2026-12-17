// Signing out: the NAS session goes, the saved sid and did go with it, and the app
// is back at the password step. The stub answers 119 to any call without a sid, so
// a client that still queried after 退出 would show an error instead of photos.
import { expect, open, test } from "nsh/test";
import { dsmRoutes } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };

test("退出 clears the session, returns to the login and asks for nothing more", async () => {
  const app = await open("../FixtureLogout.tsx", { clock: {},
    network: dsmRoutes({ auth: "no-otp", requireSid: true }),
    ...VIEWPORT,
  });

  await app.waitFor("id:tile", { timeout: 20_000 });
  expect(app.texts()).not.toContain("none");

  // The filter panels' counts are prefetched with the first page (one request each,
  // ~300 ms apart on the stub). Let them land first: "nothing after 退出" is about the
  // app's own doing, not about a count that was already in flight when the button went.
  await app.clock!.runFor(1_200);

  await app.press("id:switch-account");
  await app.waitFor("id:password-input", { timeout: 20_000 });

  // Signing out is undoable for five seconds (rule 6), so the NAS is told when that
  // window closes rather than the instant the form appears (undo.test.tsx cancels it).
  await app.waitUntil(
    () => app.requests().some((request) => (request.body ?? "").includes("SYNO.API.Auth") && (request.body ?? "").includes("method=logout")),
    { timeout: 10_000 },
  );

  // The NAS was told, and the file the app resumes from is gone (did included).
  const requests = app.requests();
  expect(requests.some((request) => (request.body ?? "").includes("SYNO.API.Auth") && (request.body ?? "").includes("method=logout"))).toBe(true);
  await app.waitFor("text:none", { timeout: 10_000 });

  // Nothing was fetched after the sign-out: the timeline went with the session.
  const logoutAt = requests.findIndex(
    (request) => (request.body ?? "").includes("SYNO.API.Auth") && (request.body ?? "").includes("method=logout"),
  );
  expect(logoutAt).toBeGreaterThanOrEqual(0);
  const after = requests.slice(logoutAt + 1).filter((request) => (request.body ?? "").includes("SYNO.Foto."));
  expect(after).toEqual([]);
  // And no 119 error is on screen: the app never asked with the cleared sid.
  expect(app.texts()).not.toContain("登录已过期，请重新输入密码");
  expect(app.shows("id:photo-grid")).toBe(false);
});
