import { expect, it } from "vitest";

import { requestTool, serve } from "../support/server.js";

it.each([
  ["an absolute URL", "http://127.0.0.2/api/x"],
  ["a path without a leading slash", "x"],
  ["a scheme-relative path", "//127.0.0.2/api/x"],
  ["a backslash", "/\\127.0.0.2/x"],
  ["a backslash after a segment", "/tickets\\..\\..\\admin"],
  ["a dot-dot segment", "/../admin"],
  ["a trailing dot-dot segment", "/tickets/.."],
  ["an encoded dot-dot segment", "/%2e%2e/admin"],
  ["a mixed-case encoded dot-dot segment", "/.%2E/admin"],
  ["an encoded slash", "/..%2fadmin"],
  ["an encoded backslash", "/..%5cadmin"],
  ["a double-encoded dot-dot segment", "/%252e%252e/admin"],
  ["a dot-dot split by a tab", "/.\t./admin"],
  ["a dot-dot split by a newline", "/.\n./admin"],
  ["a query in the path", "/tickets?admin=1"],
  ["a fragment in the path", "/tickets#x"],
  ["malformed percent-encoding", "/%zz"],
])("rejects %s without contacting the server", async (_, path) => {
  const { received, origin } = await serve();
  const tool = await requestTool(origin + "/api");
  await expect(tool.execute({ method: "GET", path }, AbortSignal.timeout(5000))).rejects.toThrow();
  expect(received).toEqual([]);
});

it("keeps an encoded path character and a single dot inside a segment", async () => {
  const { received, origin } = await serve();
  const tool = await requestTool(origin + "/api/");
  await tool.execute({ method: "GET", path: "/files/a%20b.txt/v.1" }, AbortSignal.timeout(5000));
  expect(received.map(request => request.url)).toEqual(["/api/files/a%20b.txt/v.1"]);
});
