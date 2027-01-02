import { afterEach, expect, test, vi } from "vitest";

import { readTaskSource } from "../../src/api/runs.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("each segment of a task's name is escaped, so that no question mark in it splits the path", async () => {
  const fetch = vi.fn(() => Promise.resolve(Response.json({})));
  vi.stubGlobal("fetch", fetch);
  await readTaskSource("r1", "ops/d p/le?f");
  expect(fetch).toHaveBeenCalledWith("/runs/r1/source/ops/d%20p/le%3Ff", expect.anything());
});
