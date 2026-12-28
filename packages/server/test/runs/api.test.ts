import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";

import { apiServer, call, runs, settledRun } from "../support/api-workspace.js";
import { notifying, recorded } from "../support/failure-workspace.js";
import { echo } from "../support/server-workspace.js";

// The inference child starts a task worker for its tool call, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const marker = "input-marker-5d1c";

/** A TypeScript parent that calls an inference child, which calls `echo` once and then submits. */
const nested = {
  ...echo,
  "tasks/parent/task.yaml": [
    "description: Ask the child",
    "driver: typescript",
    "input: { type: object }",
    "output: { type: object }",
    "tools: [{ alias: ask, target: child }]",
    "",
  ].join("\n"),
  "tasks/parent/task.ts":
    "export default async (input: object, { tools }: { tools: { ask(input: object): Promise<object> } }) =>\n" +
    "  ({ answer: await tools.ask({}) });\n",
  "tasks/child/task.yaml": [
    "description: Look it up",
    "driver: inference",
    "model: faux/faux-1",
    "input: { type: object }",
    "output: { type: object }",
    "tools: [{ alias: lookup, target: echo }]",
    "",
  ].join("\n"),
  "tasks/child/task.md": "Look it up.\n",
};

const boom = {
  "tasks/boom/task.yaml": "description: Fail\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
  "tasks/boom/task.ts": "export default () => {\n  throw new Error('boom');\n};\n",
};

test("a parent started with POST runs its nested calls, and reading its trace twice calls nothing", async () => {
  const driver = await createScriptedDriver([
    { name: "lookup", arguments: {} },
    { name: SUBMIT, arguments: {} },
  ]);
  const opens = vi.spyOn(driver, "open");
  const { server, port, entries } = await apiServer(nested, driver);
  const started = await call(port, "POST", "/runs", JSON.stringify({ task: "parent", input: { marker } }));
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  const first = await settledRun(port, runId);
  interface Event {
    type: string;
    name?: string;
    invocationId?: string;
    parentId?: string;
  }
  const { run, events } = first.json as { run: object; events: Event[] };
  const at = expect.any(Number) as number;
  expect(run).toEqual({ runId, task: "parent", startedAt: at, status: "succeeded", endedAt: at, origin: "request" });
  const calls = events.filter(event => event.type === "started");
  expect(calls.map(event => event.name)).toEqual(["parent", "child", "echo"]);
  const [parent, child, leaf] = calls;
  expect([parent?.parentId, child?.parentId, leaf?.parentId]).toEqual([
    undefined,
    parent?.invocationId,
    child?.invocationId,
  ]);
  expect(events.at(-1)).toMatchObject({ type: "ended", status: "succeeded" });
  expect(first.json).toEqual({ run, events: (await server.engine.runs.read(runId))?.events });
  const before = await runs(server);
  const second = await call(port, "GET", "/runs/" + runId);
  const listed = await call(port, "GET", "/runs");
  expect(second.text).toBe(first.text);
  expect(listed.json).toEqual({ runs: before });
  // Drained, so that anything a read had started would have reached the driver and history by now.
  await server.close({ graceMs: 60_000 });
  expect(opens).toHaveBeenCalledTimes(1);
  expect((await runs(server)).map(summary => summary.runId)).toEqual([runId]);
  expect(entries).toEqual([
    { level: "info", msg: "run started", runId, task: "parent" },
    { level: "info", msg: "run finished", runId, task: "parent", outcome: "succeeded" },
  ]);
  expect(JSON.stringify(entries)).not.toContain(marker);
});

test("a failed run started with POST is logged with its code and notifies once, the failure task's own run never", async () => {
  // The failure task requires `event`, so starting it with an empty input fails its run.
  const files = notifying(
    { ...echo, ...boom },
    "ops/notify",
    "{ type: object, properties: { event: { type: string } }, required: [event] }",
  );
  const { server, port, entries } = await apiServer(files);
  const failed = ((await call(port, "POST", "/runs", '{"task":"boom"}')).json as { runId: string }).runId;
  const own = ((await call(port, "POST", "/runs", '{"task":"ops/notify"}')).json as { runId: string }).runId;
  const ended = await Promise.all([settledRun(port, failed), settledRun(port, own)]);
  const status = ended.map(got => (got.json as { run: { status: string } }).run.status);
  expect(status).toEqual(["failed", "failed"]);
  await server.close({ graceMs: 60_000 });
  const code = (await server.engine.runs.read(failed))?.events.at(-1);
  expect(code).toMatchObject({ type: "ended", status: "failed" });
  const error = code?.type === "ended" ? code.error : undefined;
  const notifications = (await recorded(server, "ops/notify")).filter(run => run.runId !== own);
  expect(notifications.map(run => run.input)).toEqual([
    { event: "run failed", task: "boom", runId: failed, code: error },
  ]);
  const sent = entries.filter(entry => entry.msg === "notification sent");
  expect(sent).toEqual([
    {
      level: "info",
      msg: "notification sent",
      event: "run failed",
      runId: failed,
      notificationRunId: notifications[0]?.runId,
    },
  ]);
  const finished = entries.filter(entry => entry.msg === "run finished");
  expect(finished).toHaveLength(2);
  expect(finished).toContainEqual({ level: "error", msg: "run finished", runId: failed, task: "boom", outcome: error });
  expect(finished).toContainEqual({
    level: "error",
    msg: "run finished",
    runId: own,
    task: "ops/notify",
    outcome: "invalid",
  });
  expect(entries.filter(entry => entry.msg === "notification failed")).toEqual([]);
});

test("a run the engine refuses to start is answered by its code and is recorded under the run ID it names", async () => {
  const files = {
    "tasks/small/task.yaml":
      "description: Small\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\nlimits: { maxBytes: 16 }\n",
    "tasks/small/task.ts": "export default (input: object) => input;\n",
  };
  const { port } = await apiServer(files);
  const refused = await call(port, "POST", "/runs", JSON.stringify({ task: "small", input: { pad: "x".repeat(40) } }));
  const { runId } = refused.json as { runId: string };
  expect({ status: refused.status, json: refused.json }).toEqual({
    status: 413,
    json: { code: "limit", runId: expect.any(String) as string },
  });
  // The engine answers the refusal before it has finished recording the run, so the run may appear a moment later.
  const read = await settledRun(port, runId, true);
  expect((read.json as { run: object }).run).toEqual({
    runId,
    task: "small",
    startedAt: expect.any(Number) as number,
    status: "failed",
    endedAt: expect.any(Number) as number,
    origin: "request",
  });
});

test("a broken task file added while serving fails a healthy task's run, which the answer names", async () => {
  const { port, workspace } = await apiServer();
  await mkdir(join(workspace, "tasks/broken"));
  await writeFile(join(workspace, "tasks/broken/task.yaml"), "description: [unclosed\n");
  const refused = await call(port, "POST", "/runs", JSON.stringify({ task: "echo" }));
  const { runId } = refused.json as { runId: string };
  expect({ status: refused.status, json: refused.json }).toEqual({
    status: 400,
    json: { code: "invalid", runId: expect.any(String) as string },
  });
  expect(((await settledRun(port, runId, true)).json as { run: object }).run).toMatchObject({
    runId,
    status: "failed",
  });
});
