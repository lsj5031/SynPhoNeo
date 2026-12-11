// The album list: every album with its cover and its count.
import { test } from "nsh/test";
import { openAlbumList, openLibrary, shot } from "./lib";

test("the album list", async () => {
  const app = await openLibrary();
  await openAlbumList(app);
  await shot(app, "02-albums.png");
}, 240_000);
