import { expect, test } from "vitest";

import { versionText } from "../../src/version/commit.js";

test("a deployed commit reads as published, by its first seven characters", () => {
  expect(versionText({ commit: "0123456789abcdef0123456789abcdef01234567" })).toEqual({
    label: "Published",
    commit: "0123456",
  });
});

test("a server that reads a working tree runs no commit", () => {
  expect(versionText({})).toEqual({ label: "Working tree" });
});
