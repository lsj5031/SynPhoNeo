// A restart with a view on disk: March 2023, density 大, the 41st photo of that
// filter at the top of the grid.
import { mountRemember } from "./test/fixtures/remember-entry";

mountRemember({
  version: 1,
  density: "large",
  filter: {
    from: Math.floor(Date.UTC(2023, 2, 1) / 1000),
    to: Math.floor(Date.UTC(2023, 2, 31) / 1000) + 86_399,
    tagIds: [],
    keyword: "",
  },
  year: 2023,
  month: 3,
  itemIndex: 40,
});
