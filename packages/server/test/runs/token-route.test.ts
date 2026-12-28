import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { type Engine, inMemoryKeyValueStore, type RunReader, type RunSummary, type TaskCatalog } from "@quasit/core";

import { apiApp } from "../../src/api/app.js";
import { tokensKeeper } from "../../src/engine/token-counts.js";
import { heldResponse } from "../support/api-document.js";

/** The server's clock at every request, a quarter past nine, so the window ends at ten. */
const now = Date.parse("2026-12-27T09:15:00.000Z");
const hour = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

/** The API's app over the counts stored in `keyValues`. Reading a run answers a trace for any ID, `tokens` too. */
function stubApp(keyValues = inMemoryKeyValueStore()) {
  const reader: RunReader = {
    async *list() {
      for (const summary of [] as RunSummary[]) {
        yield Promise.resolve(summary);
      }
    },
    read: runId => Promise.resolve({ runId, task: "echo", startedAt: 1, status: "succeeded", events: [] }),
  };
  const app = apiApp(
    {
      engine: {} as Engine,
      tasks: {} as TaskCatalog,
      reader,
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 64,
      tokens: tokensKeeper(keyValues).hours,
      contracts: () => Promise.resolve({ tools: [], unreachable: [], unusable: [] }),
    },
    () => true,
  );
  return async (query = "", method = "GET") => {
    const headers = { host: "localhost", "content-type": "application/json" };
    const response = await heldResponse(
      method,
      "/runs/tokens" + query,
      await app.request("/runs/tokens" + query, { method, headers }),
    );
    const text = await response.text();
    return {
      status: response.status,
      allow: response.headers.get("allow"),
      json: text && (JSON.parse(text) as unknown),
    };
  };
}

test("answers the 192 whole hours ending with the current one, oldest first, leaving out hours with no count", async () => {
  const keyValues = inMemoryKeyValueStore();
  const counts = {
    // Just outside: the hour before the window's first.
    "2026-12-19T09:00:00.000Z": { early: 1 },
    // Just inside: the window's first hour, 192 hours before its end.
    "2026-12-19T10:00:00.000Z": { first: 2 },
    "2026-12-24T03:00:00.000Z": { middle: 3 },
    // The current hour, which has not ended.
    "2026-12-27T09:00:00.000Z": { now: 4 },
    // The hour after the window's end.
    "2026-12-27T10:00:00.000Z": { later: 5 },
  };
  for (const [key, value] of Object.entries(counts)) {
    await keyValues.set("quasit/tokens", key, value);
  }
  const got = await stubApp(keyValues)();
  expect(got).toMatchObject({ status: 200 });
  expect(got.json).toEqual({
    from: "2026-12-19T10:00:00.000Z",
    to: "2026-12-27T10:00:00.000Z",
    hours: [
      { from: "2026-12-19T10:00:00.000Z", tokens: { first: 2 } },
      { from: "2026-12-24T03:00:00.000Z", tokens: { middle: 3 } },
      { from: "2026-12-27T09:00:00.000Z", tokens: { now: 4 } },
    ],
  });
});

test("holds every hour of a window full of counts and every task name of an hour", async () => {
  const keyValues = inMemoryKeyValueStore();
  const keeper = tokensKeeper(keyValues);
  const from = Date.parse("2026-12-19T10:00:00.000Z");
  for (let index = 0; index < 193; index++) {
    await keeper.add(from + index * hour, "every", 1);
  }
  for (const task of ["b", "__proto__", "a", "constructor"]) {
    await keeper.add(now, task, 1);
  }
  const { json } = await stubApp(keyValues)();
  const { hours } = json as { hours: { from: string; tokens: Record<string, number> }[] };
  expect(hours).toHaveLength(192);
  expect(hours[0]?.from).toBe("2026-12-19T10:00:00.000Z");
  expect(Object.entries(hours.at(-1)?.tokens ?? {}).sort()).toEqual([
    ["__proto__", 1],
    ["a", 1],
    ["b", 1],
    ["constructor", 1],
    ["every", 1],
  ]);
});

test.each(["?window=7d", "?x", "?task=a&task=b", "?=", "?=v"])("refuses %s with 400 invalid", async query => {
  expect(await stubApp()(query)).toMatchObject({ status: 400, json: { code: "invalid" } });
});

test("answers 503 unavailable when the counts cannot be read", async () => {
  const keyValues = inMemoryKeyValueStore();
  vi.spyOn(keyValues, "list").mockRejectedValue(new Error("planted"));
  expect(await stubApp(keyValues)()).toMatchObject({ status: 503, json: { code: "unavailable" } });
});

test("answers HEAD, and another method with 405 and the methods allowed, never as a run", async () => {
  const ask = stubApp();
  const got = await ask();
  expect(got).toMatchObject({ status: 200, json: { hours: [] } });
  expect(Object.keys(got.json as object)).not.toContain("run");
  expect(await ask("", "HEAD")).toMatchObject({ status: 200, json: "" });
  expect(await ask("", "POST")).toMatchObject({ status: 405, allow: "GET, HEAD" });
  expect(await ask("", "DELETE")).toMatchObject({ status: 405, allow: "GET, HEAD" });
});
