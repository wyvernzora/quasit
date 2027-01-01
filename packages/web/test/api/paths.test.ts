import { afterEach, expect, test, vi } from "vitest";

import { readRun, readTaskSource } from "../../src/api/runs.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  ["a run", () => readRun("a/source/b?c"), "/runs/a%2Fsource%2Fb%3Fc"],
  ["each segment of a task", () => readTaskSource("r1", "ops/d p/le?f"), "/runs/r1/source/ops/d%20p/le%3Ff"],
])(
  "the name of %s is escaped, so that a slash or a question mark in it does not split the path",
  async (_, request, path) => {
    const fetch = vi.fn(() => Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetch);
    await request();
    expect(fetch).toHaveBeenCalledWith(path, expect.anything());
  },
);
