// The album list: every album with its cover and its count.
import { test } from "nsh/test";
import { clearConditions, openAlbumList, openLibrary, shotPair } from "./lib";

test("the album list", async () => {
  const app = await openLibrary();
  await clearConditions(app);
  await shotPair(app, "02-albums", () => openAlbumList(app), 600);
}, 300_000);
