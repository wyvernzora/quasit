import { expect, test, vi } from "vitest";

import { overlayLimits } from "@quasit/catalog";
import { inMemoryRunStore, runReader, type Engine, type TaskCatalog } from "@quasit/core";

import { checkMaxBytes } from "../../src/check/route.js";
import { apiApp } from "../../src/api/app.js";
import { heldResponse } from "../support/api-document.js";
import { apiServer, call } from "../support/api-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const status = async (port: number, ...rest: [string, string, string?, Record<string, string>?]) => {
  const got = await call(port, ...rest);
  return { status: got.status, json: got.json };
};

test("POST /check refuses as the API refuses elsewhere", async () => {
  const { port } = await apiServer(undefined, undefined, {}, { overlays: true });
  const got = await call(port, "GET", "/check");
  expect({ status: got.status, allow: got.headers.allow, json: got.json }).toEqual({
    status: 405,
    allow: "POST",
    json: { code: "method_not_allowed" },
  });
  expect(await status(port, "POST", "/check", "{}", { host: "evil.example" })).toEqual({
    status: 403,
    json: { code: "forbidden" },
  });
  expect(await status(port, "POST", "/check", "{}", { "content-type": "text/plain" })).toEqual({
    status: 415,
    json: { code: "unsupported_media_type" },
  });
});

test.each([
  ["", "must have required property 'body'"],
  ["[]", "body must be object"],
  ["null", "body must be object"],
  ['"x"', "body must be object"],
  ["{", "body must be object"],
  ['{"other":1}', "body must NOT have additional properties"],
  ['{"overlay":{},"other":1}', "body must NOT have additional properties"],
  ['{"overlay":null}', "body/overlay must be object"],
  ['{"overlay":{"tasks/planted/task.ts":1}}', "body/overlay must be string,null"],
])("the body %j is refused 400 invalid with the rule it breaks", async (body, message) => {
  const { port } = await apiServer(undefined, undefined, {}, { overlays: true });
  expect(await status(port, "POST", "/check", body)).toEqual({ status: 400, json: { code: "invalid", message } });
});

test("without --overlays a body with another key beside its overlay is refused for its shape, not as overlays_off", async () => {
  const { port } = await apiServer();
  expect(await status(port, "POST", "/check", '{"overlay":{},"other":1}')).toEqual({
    status: 400,
    json: { code: "invalid", message: "body must NOT have additional properties" },
  });
});

test("the body ceiling admits an overlay at the catalog's default limits, however its text is escaped", async () => {
  const { port } = await apiServer(undefined, undefined, {}, { overlays: true });
  // Each control character is sent as a six-byte escape.
  const overlay = { "tasks/huge/task.ts": "\u0001".repeat(overlayLimits.maxBytes) };
  const body = JSON.stringify({ overlay });
  expect(body.length).toBeGreaterThan(6 * overlayLimits.maxBytes);
  expect((await status(port, "POST", "/check", body)).status).toBe(200);
});

test("a body over the ceiling is refused 413 limit before it is checked, and nothing is answered before start-up ends", async () => {
  const check = vi.fn(() => Promise.reject(new Error("unused")));
  let ready = true;
  const app = apiApp(
    {
      engine: {} as Engine,
      tasks: {} as TaskCatalog,
      reader: runReader(inMemoryRunStore(), () => true),
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 64,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.resolve({ tools: [], unreachable: [], unusable: [] }),
      check: { overlays: true, check },
    },
    () => ready,
  );
  const ask = async (body: string) => {
    const headers = { host: "localhost", "content-type": "application/json" };
    const sent = await app.request("/check", { method: "POST", headers, body });
    const response = await heldResponse("POST", "/check", sent);
    return { status: response.status, json: await response.json() };
  };
  expect(await ask(" ".repeat(checkMaxBytes + 1))).toEqual({ status: 413, json: { code: "limit" } });
  ready = false;
  expect(await ask("{}")).toEqual({ status: 503, json: { code: "unavailable" } });
  expect(check).not.toHaveBeenCalled();
});
