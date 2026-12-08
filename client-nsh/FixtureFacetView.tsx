// A restart with the three facet filters already on: camera 180, its lens 89 and
// photos only — 60 of the fixture's 240 items.
import { mountRemember } from "./test/fixtures/remember-entry";

mountRemember({
  version: 1,
  density: "medium",
  filter: {
    cameraId: 180,
    lensId: 89,
    itemType: 0,
    tagIds: [],
    keyword: "",
  },
  year: 2024,
  month: 6,
  itemIndex: 0,
});
