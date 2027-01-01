import { expect, it } from "vitest";

import {
  codes,
  createEngine,
  createRunInspector,
  inMemoryCatalog,
  inMemoryRunStore,
  reportedError,
  ToolError,
  type HistoryOptions,
  type HostTool,
  type Invocation,
  type JsonObject,
  type RunEvent,
  type TaskRevision,
} from "@quasit/core";

import { failure } from "../support/run-failure.js";

const schema = { type: "object" };

function task(name: string, target: string): TaskRevision {
  return {
    revision: "v1",
    manifest: {
      name,
      driver: "test",
      description: name,
      input: schema,
      output: schema,
      tools: [{ alias: "next", target }],
    },
    artifact: { version: 1, payload: {} },
  };
}

type Handler = (name: string, invocation: Invocation) => Promise<JsonObject>;

/** `root` calls `child`, which calls the host tool `write`. */
function setup(thrown: unknown, handle: Handler, history?: HistoryOptions) {
  const write: HostTool = {
    contract: { name: "write", description: "", input: schema, output: schema },
    execute: async () => {
      await Promise.resolve();
      throw thrown;
    },
  };
  return createEngine({
    tasks: inMemoryCatalog([task("root", "child"), task("child", "write")]),
    drivers: {
      test: {
        versions: [1],
        open: (_, contract, invocation) =>
          Promise.resolve({ run: () => handle(contract.name, invocation), dispose: () => Promise.resolve() }),
        close: () => Promise.resolve(),
      },
    },
    policy: () => true,
    tools: [write],
    ...(history && { history }),
  });
}

it("records the text only when the capture policy approves the call's whole output", async () => {
  const text = "Ticket 7 is closed.";
  const policies: [HistoryOptions["capture"], boolean][] = [
    [({ path }) => path.length === 0, true],
    [({ path }) => path.length > 0, false],
    [() => false, false],
    [
      ({ path }) => {
        if (!path.length) {
          throw new Error("no answer");
        }
        return true;
      },
      false,
    ],
  ];
  for (const [capture, recorded] of policies) {
    const store = inMemoryRunStore();
    const engine = setup(
      new ToolError(text),
      async (name, { call }) => (name === "root" ? call("next", {}) : call("next", {}).catch(() => ({}))),
      { store, canRead: () => true, ...(capture && { capture }) },
    );
    const { runId } = await engine.invoke("root", {});
    const events = (await engine.runs.read(runId))?.events ?? [];
    const write = events.find(event => event.type === "finished" && event.status === "failed");
    expect(write).toMatchObject({ error: codes.tool });
    if (recorded) {
      expect(write).toHaveProperty("errorText", text);
    } else {
      expect(write).not.toHaveProperty("errorText");
    }
    await engine.close();
  }
});

it("keeps the text at the failed call: the trace has it, the failed task and the run do not", async () => {
  const text = "Ticket 7 is closed.";
  for (const capture of [() => true, undefined]) {
    const store = inMemoryRunStore();
    let parentSaw: unknown;
    const engine = setup(
      new ToolError(text),
      async (name, { call }) => {
        if (name === "child") {
          return call("next", {});
        }
        parentSaw = await call("next", {}).catch((error: unknown) => error);
        throw parentSaw;
      },
      { store, canRead: () => true, ...(capture && { capture }) },
    );
    const error = await failure(engine.invoke("root", {}));
    expect(parentSaw).toMatchObject({ code: codes.tool });
    expect(reportedError(parentSaw)).toBeUndefined();
    expect(error.code).toBe(codes.tool);
    expect(reportedError(error)).toBeUndefined();
    expect(error).not.toHaveProperty("cause");
    const events = (await engine.runs.read(error.runId))?.events ?? [];
    const finishes = events.filter(
      (event): event is Extract<RunEvent, { type: "finished" }> => event.type === "finished",
    );
    expect(finishes.map(({ status, error }) => ({ status, error }))).toEqual(
      Array(3).fill({ status: "failed", error: codes.tool }),
    );
    const [write, child, root] = finishes;
    expect(write?.errorText).toBe(capture ? text : undefined);
    expect(child).not.toHaveProperty("errorText");
    expect(root).not.toHaveProperty("errorText");
    expect(JSON.stringify(events.filter(event => event !== write))).not.toContain(text);
    const details = await createRunInspector(engine.runs).invocation(error.runId, write?.invocationId ?? "");
    expect(details?.errorText).toBe(capture ? text : undefined);
    await engine.close();
  }
});
