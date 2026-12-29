import { afterEach, expect, test, vi } from "vitest";

import { readRun, readTaskSource, runWorkflow } from "../../src/api/runs.js";
import { deleteSecret } from "../../src/connections/secret-requests.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  ["a run", () => readRun("a/source/b?c"), "/runs/a%2Fsource%2Fb%3Fc"],
  ["a workflow", () => runWorkflow("a/b #1"), "/workflows/a%2Fb%20%231/run"],
  ["a secret", () => deleteSecret("crm/key?"), "/secrets/crm%2Fkey%3F"],
  ["a run and a task", () => readTaskSource("a/b", "ops/deep/leaf"), "/runs/a%2Fb/source/ops/deep/leaf"],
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
