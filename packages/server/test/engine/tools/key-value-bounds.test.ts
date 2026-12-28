import { expect, it, onTestFinished, test, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  type JsonObject,
  type KeyValueStore,
  QuasitError,
  reportedError,
  type TaskRevision,
} from "@quasit/core";

import { keyValueTools } from "../../../src/engine/tools/key-value.js";
import { triggerServer } from "../../support/trigger-workspace.js";

import { callTool, keyValueFiles } from "./key-value-workspace.js";
import { invocation } from "./lease-workspace.js";

// Every call starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const refusedText = "A key, prefix or after is not valid text: it holds a NUL or an unpaired surrogate.";
const tooLarge = "The value is too large: its JSON text may hold at most 262,144 bytes in UTF-8.";

const long = (length: number) => "k".repeat(length);

it("takes every bound at its edge and fails a call just past it as invalid", async () => {
  // The clock stands still, so the entry with the shortest time-to-live is still there at the end.
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { server } = await triggerServer(keyValueFiles);
  const accepted: [string, JsonObject][] = [
    ["set", { key: "k", value: 1 }],
    ["set", { key: long(512), value: 1 }],
    ["set", { key: "\u{1f600}".repeat(512), value: 1 }],
    ["set", { key: "ttl-low", value: 1, ttlSeconds: 1 }],
    ["set", { key: "ttl-high", value: 1, ttlSeconds: 31536000 }],
    ["get", { key: long(512) }],
    ["delete", { key: long(512) }],
    ["list", { prefix: "", after: "" }],
    ["list", { prefix: long(512), after: long(512) }],
    ["list", { limit: 1 }],
    ["list", { limit: 1000 }],
  ];
  for (const [tool, input] of accepted) {
    expect(await callTool(server, tool, input)).toHaveProperty("output");
  }
  const refused: [string, JsonObject][] = [
    ["set", { key: "", value: 1 }],
    ["set", { key: long(513), value: 1 }],
    ["set", { key: "\u{1f600}".repeat(513), value: 1 }],
    ["set", { key: "ttl-zero", value: 1, ttlSeconds: 0 }],
    ["set", { key: "ttl-over", value: 1, ttlSeconds: 31536001 }],
    ["set", { key: "ttl-half", value: 1, ttlSeconds: 1.5 }],
    ["set", { key: "no-value" }],
    ["set", { key: "extra", value: 1, extra: true }],
    ["get", { key: "" }],
    ["get", { key: long(513) }],
    ["delete", { key: "" }],
    ["delete", { key: long(513) }],
    ["list", { prefix: long(513) }],
    ["list", { after: long(513) }],
    ["list", { limit: 0 }],
    ["list", { limit: 1001 }],
    ["list", { limit: 1.5 }],
  ];
  for (const [tool, input] of refused) {
    expect([tool, input, await callTool(server, tool, input)]).toMatchObject([tool, input, { code: codes.invalid }]);
  }
  // None of the refused calls stored its key.
  const { output } = await callTool(server, "list", { prefix: "ttl-" });
  expect(output).toEqual({ entries: ["ttl-high", "ttl-low"].map(key => ({ key, value: 1 })) });
  expect((await callTool(server, "get", { key: "no-value" })).output).toEqual({ found: false });
});

it("fails a value larger than its byte bound with a sentence that does not quote it, counting UTF-8 bytes", async () => {
  const { server } = await triggerServer(keyValueFiles);
  // Two bytes of quotes, and each "é" takes two bytes in UTF-8.
  const fits = ["a".repeat(262142), "é".repeat(131071)];
  for (const value of fits) {
    expect((await callTool(server, "set", { key: "fits", value })).output).toEqual({});
  }
  for (const value of ["a".repeat(262143), "é".repeat(131072)]) {
    const { runId, code } = await callTool(server, "set", { key: "large", value });
    expect(code).toBe(codes.tool);
    const { finished } = await invocation(server, runId, "kv/set");
    expect(finished).toMatchObject({ status: "failed", error: codes.tool, errorText: tooLarge });
  }
  expect((await callTool(server, "get", { key: "large" })).output).toEqual({ found: false });
});

it("fails a key, prefix or after that is not valid text with a fixed sentence the trace keeps", async () => {
  const { server } = await triggerServer(keyValueFiles);
  const calls: [string, JsonObject][] = [
    ["get", { key: "a\u0000b" }],
    ["set", { key: "a\u0000b", value: 1 }],
    ["delete", { key: "a\u0000b" }],
    ["list", { prefix: "a\u0000" }],
    ["list", { after: "a\u0000" }],
  ];
  for (const [tool, input] of calls) {
    const { runId, code } = await callTool(server, tool, input);
    expect(code).toBe(codes.tool);
    const { finished } = await invocation(server, runId, "kv/" + tool);
    expect(finished).toMatchObject({ status: "failed", error: codes.tool, errorText: refusedText });
  }
});

/** A task that calls the key-value tool it is named after, bound as `kv` with a pinned namespace. */
function task(target: string): TaskRevision {
  const schema = { type: "object" };
  return {
    revision: "v1",
    manifest: {
      name: target.replace("/", "-"),
      driver: "test",
      description: target,
      input: schema,
      output: schema,
      tools: [{ alias: "kv", target, with: { namespace: "notes" } }],
    },
    artifact: { version: 1, payload: {} },
  };
}

test("fails a call whose store is unavailable with tool and no text, for every tool", async () => {
  const down = () => Promise.reject(new QuasitError(codes.unavailable, "Database request failed"));
  const store: KeyValueStore = { get: down, set: down, delete: down, list: down };
  const calls: [string, JsonObject][] = [
    ["kv/get", { key: "item" }],
    ["kv/set", { key: "item", value: 1 }],
    ["kv/delete", { key: "item" }],
    ["kv/list", {}],
  ];
  const caught: unknown[] = [];
  const engine = createEngine({
    tasks: inMemoryCatalog(calls.map(([target]) => task(target))),
    drivers: {
      test: {
        versions: [1],
        open: (_, contract, { call }) =>
          Promise.resolve({
            async run() {
              const input = calls.find(([target]) => target.replace("/", "-") === contract.name)?.[1] ?? {};
              caught.push(await call("kv", input).catch((error: unknown) => error));
              return {};
            },
            dispose: () => Promise.resolve(),
          }),
        close: () => Promise.resolve(),
      },
    },
    policy: () => true,
    tools: keyValueTools(store),
  });
  try {
    for (const [target] of calls) {
      await engine.invoke(target.replace("/", "-"), {});
    }
  } finally {
    await engine.close();
  }
  expect(caught).toHaveLength(4);
  for (const error of caught) {
    expect(error).toMatchObject({ code: codes.tool, message: "Tool failed: kv" });
    expect(reportedError(error)).toBeUndefined();
  }
});
