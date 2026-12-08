// A restart that was left in the album view with the facet panel ordered by name:
// version 2 of view.json, so the two fields it adds are the thing under test.
import { mountRemember } from "./test/fixtures/remember-entry";

mountRemember({
  version: 2,
  view: "albums",
  facetSort: "name",
  density: "medium",
  filter: { tagIds: [], keyword: "" },
  year: 2024,
  month: 6,
  itemIndex: 0,
});
