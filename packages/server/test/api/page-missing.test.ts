import { expect, test, vi } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";

// Opening a server can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

vi.mock("node:fs", async original => {
  const actual = await original<typeof import("node:fs")>();
  // The web package as it is before its page has been built.
  const built = (path: unknown) => String(path).endsWith("/dist/page/index.html");
  return { ...actual, existsSync: (path: string) => !built(path) && actual.existsSync(path) };
});

test("without a built page the server starts, /ui/ is not found and the API answers", async () => {
  const { port } = await apiServer();
  const page = await call(port, "GET", "/ui/");
  expect([page.status, page.json]).toEqual([404, { code: "not_found" }]);
  expect((await call(port, "GET", "/runs")).json).toEqual({ runs: [] });
});
