import { expect, test } from "vitest";

import { versionText } from "../src/version.js";

test("a deployed commit reads as published, by its first 12 characters", () => {
  expect(versionText({ commit: "0123456789abcdef0123456789abcdef01234567" })).toEqual({
    label: "Published",
    commit: "0123456789ab",
  });
});

test("a server that reads a working tree runs no commit, and says so", () => {
  expect(versionText({})).toEqual({ label: "Working tree" });
});
