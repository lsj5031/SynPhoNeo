// The word the NAS is asked for. An all-digit word is refused with
// `120 keyword reason=type`, so it gains one trailing space; nothing else changes.
import { expect, test } from "nsh/test";
import { searchTerm } from "../src/synology";

test("a word goes out trimmed, as typed", () => {
  expect(searchTerm("  IMG_0001 ")).toBe("IMG_0001");
  expect(searchTerm("sample")).toBe("sample");
});

test("an all-digit word gets the space the NAS needs", () => {
  expect(searchTerm("2026")).toBe("2026 ");
  expect(searchTerm(" 1226 ")).toBe("1226 ");
});

test("a word that mixes digits and letters is left alone", () => {
  expect(searchTerm("sample_2026")).toBe("sample_2026");
  expect(searchTerm("20 26")).toBe("20 26");
});
