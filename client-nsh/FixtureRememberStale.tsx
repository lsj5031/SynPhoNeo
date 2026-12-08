// The same view, but the photo it names is gone: the filter narrowed, so index
// 5,000 no longer exists. The app must land on that month's first photo.
import { mountRemember } from "./test/fixtures/remember-entry";

mountRemember({
  version: 1,
  density: "medium",
  filter: {
    from: Math.floor(Date.UTC(2023, 2, 1) / 1000),
    to: Math.floor(Date.UTC(2023, 2, 31) / 1000) + 86_399,
    tagIds: [],
    keyword: "",
  },
  year: 2023,
  month: 3,
  itemIndex: 5_000,
});
