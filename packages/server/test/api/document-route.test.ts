import { expect, test } from "vitest";

import { apiDocument } from "@quasit/api";

import { apiServer, call } from "../support/api-workspace.js";

test("GET /openapi.json answers the API document, and HEAD its headers alone", async () => {
  const { port } = await apiServer();
  const got = await call(port, "GET", "/openapi.json");
  expect([got.status, got.headers["content-type"], got.json]).toEqual([200, "application/json", apiDocument]);
  expect((got.json as { openapi: string }).openapi).toBe("3.1.1");
  const head = await call(port, "HEAD", "/openapi.json");
  expect([head.status, head.text]).toEqual([200, ""]);
});

test("/openapi.json is behind the same guards as every route", async () => {
  const { port } = await apiServer();
  const foreign = await call(port, "GET", "/openapi.json", undefined, { host: "evil.example" });
  expect([foreign.status, foreign.json]).toEqual([403, { code: "forbidden" }]);
  const posted = await call(port, "POST", "/openapi.json", "{}");
  expect([posted.status, posted.headers.allow, posted.json]).toEqual([
    405,
    "GET, HEAD",
    { code: "method_not_allowed" },
  ]);
});
