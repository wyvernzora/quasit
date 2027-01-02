import { Hono } from "hono";
import { expect, test, vi } from "vitest";

import { pageDirectory, pageRoute } from "../../src/api/page-route.js";

vi.mock("node:fs", async original => {
  const actual = await original<typeof import("node:fs")>();
  // The web package as it is before its page has been built.
  return {
    ...actual,
    existsSync: (path: string) => !path.endsWith("/dist/page/index.html") && actual.existsSync(path),
  };
});

test("without a built page /ui/ is not found", async () => {
  const app = new Hono();
  pageRoute(app, pageDirectory());
  expect((await app.request("/ui/")).status).toBe(404);
});
