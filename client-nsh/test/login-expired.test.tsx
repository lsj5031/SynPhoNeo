// A session that ends while an album is open: the bar says the session ended, the
// grid under it stays browsable, and the re-login comes back to that album at the
// place it was left — not to the album chooser at the top.
import { expect, open, test } from "nsh/test";
import { dsmRoutes, ENDPOINT, itemPage } from "./fixtures/dsm";

const VIEWPORT = { width: 1280, height: 860 };
const PASSWORD = "fixture-password";

interface Control {
  expire: boolean;
  rejectLogin?: boolean;
}

/** One album of 40 photos on the fixture NAS: the fixture's view file names it. */
function oneAlbum(control: Control) {
  const base = dsmRoutes({ auth: "no-otp", acceptPassword: PASSWORD, control });
  const handler = base[ENDPOINT];
  return {
    ...base,
    [ENDPOINT]: async (request: { url: string; body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      const api = params.get("api");
      if (api === "SYNO.Foto.Browse.Album" && params.get("method") === "list") {
        return {
          body: {
            success: true,
            data: {
              list: [
                {
                  id: 500,
                  name: "册",
                  item_count: 40,
                  type: "normal",
                  shared: false,
                  additional: {
                    thumbnail: { unit_id: 900001, cache_key: "c500", sm: "ready", m: "ready", xl: "ready" },
                  },
                },
              ],
            },
          },
        };
      }
      if (params.get("album_id") === "500") {
        if (params.get("method") === "count") {
          return { body: { success: true, data: { count: 40 } } };
        }
        return { body: { success: true, data: { list: itemPage(0, 40, 40) } } };
      }
      return handler(request);
    },
  };
}

test("a session that ends in an album says so, and the re-login returns to that place", async () => {
  const control: Control = { expire: false };
  const app = await open("../FixtureReloginView.tsx", { clock: {}, network: oneAlbum(control), ...VIEWPORT });

  // The remembered view opens that album, scrolled where it was left: the first
  // photo sits above the top of the grid.
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => (app.layout("label:IMG_00001.jpg")?.y ?? 0) < 0, { timeout: 20_000 });
  const before = app.layout("label:IMG_00001.jpg");
  expect(before).not.toBe(null);

  // The NAS sweeps the session and refuses the stored password: the bar, not a dead
  // grid, and the password problem named.
  control.expire = true;
  control.rejectLogin = true;
  await app.waitFor("id:relogin-banner", { timeout: 20_000 });
  expect(app.texts().some((text) => text.includes("会话已过期"))).toBe(true);
  await app.waitFor("id:relogin-reason", { timeout: 10_000 });
  expect(app.texts().some((text) => text.includes("保存的密码不能用了"))).toBe(true);
  // Still the album, still browsable under the bar.
  expect(app.shows("id:album-photos")).toBe(true);

  await app.press("id:relogin-open");
  await app.waitFor("id:switch-url", { timeout: 20_000 });
  // Not a switch of account: the form says what happened and what it will do.
  expect(app.texts()).toContain("重新登录");
  expect(app.texts().some((text) => text.includes("回到刚才的相册和位置"))).toBe(true);

  await app.type("id:password-input", PASSWORD);
  await app.submit("id:password-input");

  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(
    () => (app.layout("label:IMG_00001.jpg")?.y ?? 1) === before!.y,
    { timeout: 20_000 },
  );
  const again = app.layout("label:IMG_00001.jpg");
  expect(again?.y).toBe(before!.y);
});
