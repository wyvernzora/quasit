import { expect, test } from "vitest";

import { versionText } from "../src/version.js";

test("a deployed commit reads as published, by its first seven characters, and its workflows run it", () => {
  expect(versionText({ commit: "0123456789abcdef0123456789abcdef01234567" })).toEqual({
    label: "Published",
    commit: "0123456",
    runs: "Workflows run Published.",
  });
});

test("a server that reads a working tree runs no commit, and its workflows run the working tree", () => {
  expect(versionText({})).toEqual({ label: "Working tree", runs: "Workflows run the working tree." });
});
