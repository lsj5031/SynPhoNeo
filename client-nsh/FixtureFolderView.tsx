// A restart with a folder selected: /2026/家庭照片 (id 101) was the view, and the
// tree has to open down to it again.
import { mountRemember } from "./test/fixtures/remember-entry";

mountRemember({
  version: 1,
  density: "medium",
  filter: {
    folderId: 101,
    folderName: "/2026/家庭照片",
    tagIds: [],
    keyword: "",
  },
  year: 2024,
  month: 6,
  itemIndex: 0,
});
