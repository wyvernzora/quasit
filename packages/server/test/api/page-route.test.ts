import { expect, test, vi } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";

// Opening a server can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const policy = "default-src 'self'; style-src 'self' 'unsafe-inline'";

test("serves the built page at /ui/ with its headers, and redirects / to it", async () => {
  const { port } = await apiServer();
  const page = await call(port, "GET", "/ui/");
  expect(page.status).toBe(200);
  expect(page.headers["content-type"]).toMatch(/^text\/html/);
  expect(page.text).toContain('<div id="root">');
  const script = /src="(\/ui\/assets\/[^"]+\.js)"/.exec(page.text)?.[1];
  if (script === undefined) {
    throw new Error("The page names no script");
  }
  const asset = await call(port, "GET", script);
  expect(asset.status).toBe(200);
  expect(asset.headers["content-type"]).toMatch(/^text\/javascript/);
  for (const { headers } of [page, asset]) {
    expect([headers["cache-control"], headers["content-security-policy"], headers["x-content-type-options"]]).toEqual([
      "no-store",
      policy,
      "nosniff",
    ]);
  }
  for (const path of ["/", "/ui"]) {
    const moved = await call(port, "GET", path);
    const { location, "content-security-policy": csp, "x-content-type-options": sniff } = moved.headers;
    expect([moved.status, location, csp, sniff]).toEqual([302, "/ui/", policy, "nosniff"]);
  }
});

test("the page is behind the Host check, and a file it does not hold is not found", async () => {
  const { port } = await apiServer();
  const foreign = await call(port, "GET", "/ui/", undefined, { host: "quasit.example:8081" });
  expect([foreign.status, foreign.json]).toEqual([403, { code: "forbidden" }]);
  const missing = await call(port, "GET", "/ui/missing.js");
  expect([missing.status, missing.json]).toEqual([404, { code: "not_found" }]);
  // A path that climbs out of the page reaches no file, whether the adapter or the route refuses it.
  for (const path of ["/ui/../package.json", "/ui/%2e%2e/package.json", "/ui/..%2fpackage.json"]) {
    const climbed = await call(port, "GET", path);
    expect([path, climbed.json]).toEqual([path, { code: climbed.status === 400 ? "invalid" : "not_found" }]);
  }
});
