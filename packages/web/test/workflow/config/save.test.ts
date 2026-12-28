import { afterEach, expect, test, vi } from "vitest";

import { goFrom } from "../../../src/workflow/config/save.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a settled write opens its page only while the address is still the page that sent it", () => {
  const location = { hash: "#workflows/new" };
  vi.stubGlobal("location", location);
  goFrom("#workflows/new", "#workflows/w1/config");
  expect(location.hash).toBe("#workflows/w1/config");
  location.hash = "#runs";
  goFrom("#workflows/w1/config", "#workflows?folder=");
  expect(location.hash).toBe("#runs");
});
