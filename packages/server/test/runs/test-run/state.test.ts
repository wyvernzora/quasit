import type { ServerResponse } from "node:http";

import { expect, test, vi } from "vitest";

import type { InvokeOptions, Json, JsonObject } from "@quasit/core";

import { serve } from "../../../../driver-mcp/test/server.js";
import { apiServer, settledRun } from "../../support/api-workspace.js";

import { finished, post, stateFiles } from "./workspace.js";

// Every run here starts a TypeScript worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const live = ["lease/*", "kv/*", "gate/request"];
const claim = (key: string): Json => ["claim", { entries: [{ key }], ttlSeconds: 600 }];

/** A server over the state tasks, and a gate whose requests wait until the test lets them through. */
async function stateServer() {
  const waiting: ServerResponse[] = [];
  const arrived = Promise.withResolvers<undefined>();
  const gate = await serve((_, response) => {
    waiting.push(response);
    arrived.resolve(undefined);
  });
  const open = () => {
    for (const response of waiting) {
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    }
  };
  const { port } = await apiServer(stateFiles(gate.origin));
  /** The outputs of the calls, made in one run of `call`, a test run when `test` is true. */
  async function calls(list: Json[], test = false) {
    const { run, events } = await finished(port, {
      task: "call",
      input: { calls: list },
      ...(test && { test: { live } }),
    });
    expect(run.status).toBe("succeeded");
    const output = events.at(-2);
    return (output?.type === "finished" && (output.output?.value as JsonObject | undefined)?.outputs) as JsonObject[];
  }
  return { port, arrived: arrived.promise, open, calls };
}

test("a lease a test run claims is free in a normal run during it and after it, and the reverse", async () => {
  const { port, arrived, open, calls } = await stateServer();
  const started = await post(port, { task: "hold", input: { key: "k" }, test: { live } });
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  // The test run has claimed `k` and waits on the gate.
  await arrived;
  expect(await calls([claim("k")])).toEqual([{ claimed: ["k"] }]);
  open();
  const held = await settledRun(port, runId);
  expect((held.json as { run: JsonObject }).run).toMatchObject({ status: "succeeded", test: true });
  expect(JSON.stringify(held.json)).toContain('"claimed":["k"]');
  expect(await calls([claim("k")])).toEqual([{ claimed: [] }]);
  expect(await calls([claim("k")], true)).toEqual([{ claimed: ["k"] }]);
});

test("a key a test run writes is its own and gone after it, and the server's keys are not visible to it", async () => {
  const { calls } = await stateServer();
  const set = (key: string, value: number): Json => ["set", { key, value }];
  const get = (key: string): Json => ["get", { key }];
  expect(await calls([set("mine", 1), get("mine")], true)).toEqual([{}, { found: true, value: 1 }]);
  expect(await calls([get("mine")])).toEqual([{ found: false }]);
  expect(await calls([set("server", 2)])).toEqual([{}]);
  expect(await calls([get("server")], true)).toEqual([{ found: false }]);
  expect(await calls([get("server")])).toEqual([{ found: true, value: 2 }]);
});

test("a test run that the server's engine starts or invokes has its own leases and keys too", async () => {
  const { server } = await apiServer(stateFiles("http://127.0.0.1:9"));
  const set = (key: string, value: number): Json => ["set", { key, value }];
  const get = (key: string): Json => ["get", { key }];
  const outputs = (output: JsonObject) => output.outputs;
  const invoke = async (calls: Json[], options?: InvokeOptions) =>
    outputs((await server.engine.invoke("call", { calls }, options)).output);
  const options = { test: { live } };
  expect(await invoke([claim("k"), set("mine", 1)], options)).toEqual([{ claimed: ["k"] }, {}]);
  expect(await invoke([claim("k"), get("mine"), set("server", 2)])).toEqual([{ claimed: ["k"] }, { found: false }, {}]);
  const handle = await server.engine.start("call", { calls: [claim("k"), get("server")] }, options);
  expect(outputs((await handle.result).output)).toEqual([{ claimed: ["k"] }, { found: false }]);
  expect(await invoke([get("server")])).toEqual([{ found: true, value: 2 }]);
});
