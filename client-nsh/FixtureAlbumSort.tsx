// A restart with a view on disk: album 77 was given 文件名 · A→Z, and the library
// kept its own order. Opening the album again must show it the way it was left.
import { mountRemember } from "./test/fixtures/remember-entry";

mountRemember({
  version: 2,
  view: "albums",
  place: { kind: "albums", albumId: 77, name: "两种顺序" },
  facetSort: "count",
  density: "medium",
  sort: "takentime:desc",
  albumSorts: { "77": "filename:asc" },
  filter: { tagIds: [], keyword: "" },
  year: 0,
  month: 0,
  itemIndex: 0,
});
