// 重连 / 刷新 reloads the whole visible screen: the current timeline and whichever
// panel or album view is open, each through its own existing path.
import { expect, open, test, type App, type StubResponse } from "nsh/test";
import compact from "./fixtures/timeline-buckets-compact.json";
import { dsmRoutes, ENDPOINT } from "./fixtures/dsm";
import { goAlbums, openFilter } from "./fixtures/nav";

const VIEWPORT = { width: 1600, height: 1000 };
const PASSWORD = "fixture-password";

type Request = { url: string; body?: string | null };
type Network = NonNullable<NonNullable<Parameters<typeof open>[1]>["network"]>;

function controlled() {
  const base = dsmRoutes({ auth: "no-otp", buckets: compact.months, total: compact.total });
  const entry = base[ENDPOINT];
  const fail = { all: false, facets: false, folders: false, albums: false, albumPhotos: false };
  const network: Network = {
    ...base,
    [ENDPOINT]: async (request: Request) => {
      const body = request.body ?? "";
      const params = new URLSearchParams(body);
      if (fail.all) return { body: { success: false, error: { code: 801 } } };
      if (fail.facets && params.get("api") === "SYNO.Foto.Search.Filter") {
        return { body: { success: false, error: { code: 801 } } };
      }
      if (fail.folders && params.get("api") === "SYNO.Foto.Browse.Folder") {
        return { body: { success: false, error: { code: 801 } } };
      }
      if (
        fail.albums &&
        params.get("api") === "SYNO.Foto.Browse.Album" &&
        params.get("method") === "list"
      ) {
        return { body: { success: false, error: { code: 801 } } };
      }
      if (fail.albumPhotos && params.get("api") === "SYNO.Foto.Browse.Item" && params.get("album_id") !== null) {
        return { body: { success: false, error: { code: 801 } } };
      }
      return entry(request);
    },
  };
  return { network, fail };
}

async function signIn(network: Network): Promise<App> {
  const app = await open("../FixtureApp.tsx", { clock: {}, network, ...VIEWPORT });
  await app.waitFor("id:password-input", { timeout: 20_000 });
  await app.type("id:password-input", PASSWORD);
  await app.press("id:password-submit");
  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  return app;
}

test("重连 reloads the open camera panel and the timeline together", async () => {
  const { network, fail } = controlled();
  const app = await signIn(network);
  await openFilter(app, "camera");
  await app.waitFor("id:camera-option-180", { timeout: 20_000 });

  // The connection drops: refresh fails for both the timeline and the open facets.
  fail.all = true;
  await app.keyboard.press("r");
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.waitFor("id:facet-error", { timeout: 20_000 });
  expect(app.shows("id:reconnect")).toBe(true);
  // The grid did not go blank while the refresh failed.
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);

  fail.all = false;
  await app.press("id:reconnect");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => !app.shows("id:facet-error"), { timeout: 20_000 });
  await app.waitFor("id:camera-option-180", { timeout: 20_000 });
  expect(app.shows("label:IMG_00001.jpg")).toBe(true);
});

test("重连 reloads the folder tree that is open", async () => {
  const { network, fail } = controlled();
  const app = await signIn(network);
  await app.keyboard.press("f");
  await app.waitFor("id:folder-node-90", { timeout: 20_000 });

  fail.all = true;
  await app.keyboard.press("r");
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.waitFor("id:folder-error", { timeout: 20_000 });
  expect(app.shows("id:reconnect")).toBe(true);

  fail.all = false;
  await app.press("id:reconnect");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => !app.shows("id:folder-error"), { timeout: 20_000 });
  await app.waitFor("id:folder-node-90", { timeout: 20_000 });
});

test("刷新 on the album chooser reloads the album list", async () => {
  const { network, fail } = controlled();
  const app = await signIn(network);
  fail.albums = true;
  await goAlbums(app);
  await app.waitFor("id:album-error", { timeout: 20_000 });

  fail.albums = false;
  await app.keyboard.press("r");
  await app.waitUntil(() => !app.shows("id:album-error"), { timeout: 20_000 });
  await app.waitFor("id:album-8", { timeout: 20_000 });
});

test("refreshing an open album reloads its photos; failure keeps its grid and 重试 recovers", async () => {
  const { network, fail } = controlled();
  const app = await signIn(network);
  await goAlbums(app);
  await app.waitFor("id:album-7", { timeout: 20_000 });
  await app.press("id:album-7");
  await app.waitFor("id:album-photos", { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });

  fail.albumPhotos = true;
  await app.keyboard.press("r");
  await app.waitFor("id:offline-banner", { timeout: 20_000 });
  await app.waitFor("id:retry", { timeout: 10_000 });
  // The old album photos stay on screen under the failed refresh.
  expect(app.shows("id:album-photos")).toBe(true);
  expect(app.count("id:tile")).toBeGreaterThan(0);

  fail.albumPhotos = false;
  await app.keyboard.press("r");
  await app.waitUntil(() => !app.shows("id:offline-banner"), { timeout: 20_000 });
  await app.waitUntil(() => app.count("id:tile") > 0, { timeout: 20_000 });
  expect(app.shows("id:album-photos")).toBe(true);
});
