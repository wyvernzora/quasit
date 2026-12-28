import { expect, test, vi } from "vitest";

import { overlayLimits } from "@quasit/catalog";
import { inMemoryRunStore, runReader, type Engine, type TaskCatalog } from "@quasit/core";

import { checkMaxBytes } from "../../src/check/route.js";
import { apiApp } from "../../src/api/app.js";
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
  for (const body of ["", "[]", "null", '"x"', "{", '{"other":1}', '{"overlay":{},"other":1}']) {
    expect([body, await status(port, "POST", "/check", body)]).toEqual([
      body,
      { status: 400, json: { code: "invalid" } },
    ]);
  }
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
    const response = await app.request("/check", { method: "POST", headers, body });
    return { status: response.status, json: await response.json() };
  };
  expect(await ask(" ".repeat(checkMaxBytes + 1))).toEqual({ status: 413, json: { code: "limit" } });
  ready = false;
  expect(await ask("{}")).toEqual({ status: 503, json: { code: "unavailable" } });
  expect(check).not.toHaveBeenCalled();
});
