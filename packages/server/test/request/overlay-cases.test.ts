import { expect, test, vi } from "vitest";

import type { JsonObject, RunEvent } from "@quasit/core";

import { apiServer, call, settledRun } from "../support/api-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each check and each TypeScript run starts a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const files = { ...echoing("base"), "tasks/echo/cases/old.json": '{ "input": {} }\n' };
const replaced = { "tasks/echo/task.ts": echoing("overlay")["tasks/echo/task.ts"] };
// Even a case whose expectation the task could never meet: the server never runs a case.
const cases = { "tasks/echo/cases/new.json": '{ "expect": { "never": true } }\n', "tasks/echo/cases/old.json": null };
const stray =
  "tasks/nope/cases/one.json: A case must lie beside a task's files, and tasks/nope/ holds no task under the overlay";

const check = async (port: number, overlay: object) => {
  const { status, json } = await call(port, "POST", "/check", JSON.stringify({ overlay }));
  const answer = { ...(json as JsonObject) };
  delete answer.types;
  return { status, answer };
};

async function ran(port: number, overlay: object) {
  const started = await call(port, "POST", "/runs", JSON.stringify({ task: "echo", input: {}, test: {}, overlay }));
  if (started.status !== 202) {
    return { status: started.status, json: started.json };
  }
  const { runId } = started.json as { runId: string };
  const { events } = (await settledRun(port, runId)).json as { events: RunEvent[] };
  const end = events.findLast(event => event.type === "finished");
  return { status: started.status, output: end?.type === "finished" ? end.output?.value : undefined };
}

test("a check under an overlay that holds cases answers as without them", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const without = await check(port, replaced);
  expect(without.status).toBe(200);
  expect(await check(port, { ...replaced, ...cases })).toEqual(without);
});

test("a test run under an overlay that holds cases runs as without them", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  expect(await ran(port, { ...replaced, ...cases })).toEqual({ status: 202, output: { from: "overlay" } });
});

test("a check and a test run refuse a case beside no task with the catalog's message", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true });
  const overlay = { ...replaced, "tasks/nope/cases/one.json": '{ "input": {} }\n' };
  const { status, answer } = await check(port, overlay);
  expect([status, answer.ok, answer.diagnostics]).toEqual([
    200,
    false,
    [{ file: "tasks/nope/cases/one.json", code: "invalid", message: stray.slice(stray.indexOf(": ") + 2) }],
  ]);
  expect(await ran(port, overlay)).toEqual({ status: 400, json: { code: "invalid", message: stray } });
});

test("a check and a save refuse a case nested deeper than a case may nest, quoting none of it", async () => {
  const { port } = await apiServer(files, undefined, {}, { overlays: true, save: true });
  const deep = '{"input":' + '{"a":'.repeat(6000) + "1" + "}".repeat(6001);
  const overlay = JSON.stringify({ overlay: { "tasks/echo/cases/deep.json": deep } });
  const refused = {
    code: "invalid",
    message: 'Overlay "tasks/echo/cases/deep.json": Not a case: Expected at most 128 nested levels',
  };
  for (const path of ["/check", "/files"]) {
    const got = await call(port, "POST", path, overlay);
    expect([path, got.status, got.json]).toEqual([path, 400, refused]);
  }
});
