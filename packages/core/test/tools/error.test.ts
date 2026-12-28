import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  createRunInspector,
  inMemoryCatalog,
  inMemoryRunStore,
  QuasitError,
  reportedError,
  ToolError,
  type HistoryOptions,
  type HostTool,
  type Invocation,
  type JsonObject,
  type RunEvent,
  type TaskLimits,
  type TaskRevision,
} from "@quasit/core";

import { failure } from "../support/run-failure.js";

const schema = { type: "object" };

function task(name: string, target: string, limits?: Partial<TaskLimits>): TaskRevision {
  return {
    revision: "v1",
    manifest: {
      name,
      driver: "test",
      description: name,
      input: schema,
      output: schema,
      tools: [{ alias: "next", target }],
      ...(limits && { limits }),
    },
    artifact: { version: 1, payload: {} },
  };
}

const Lookalike = class ToolError extends Error {
  override name = "ToolError";
};

type Handler = (name: string, invocation: Invocation) => Promise<JsonObject>;

/** `root` calls `child`, which calls the host tool `write`. */
function setup(thrown: unknown, handle: Handler, history?: HistoryOptions, limits?: Partial<TaskLimits>) {
  const write: HostTool = {
    contract: { name: "write", description: "", input: schema, output: schema },
    execute: async () => {
      await Promise.resolve();
      throw thrown;
    },
  };
  return createEngine({
    tasks: inMemoryCatalog([task("root", "child"), task("child", "write", limits)]),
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

/** The error the child task receives from its call to the host tool. */
async function toolFailure(thrown: unknown) {
  let caught: unknown;
  const engine = setup(thrown, async (name, { call }) => {
    if (name === "root") {
      return call("next", {});
    }
    caught = await call("next", {}).catch((error: unknown) => error);
    return {};
  });
  await engine.invoke("root", {});
  await engine.close();
  return caught;
}

it("gives the direct caller a reported error's text, capped, and nothing for any other throw", async () => {
  const reported = await toolFailure(new ToolError("Ticket 7 is closed. Reopen it first."));
  expect(reported).toMatchObject({ code: codes.tool, message: "Tool failed: next" });
  expect(reportedError(reported)).toBe("Ticket 7 is closed. Reopen it first.");
  expect(reportedError(await toolFailure(new ToolError("x".repeat(5000))))).toBe("x".repeat(1024));
  const others = [
    new Error("private"),
    "private",
    { text: "private", message: "private" },
    new QuasitError(codes.tool, "private", { cause: new ToolError("private") }),
    // A dependency can bundle its own class of that name, whose messages carry paths and command output.
    Object.assign(new Error("private"), { name: "ToolError" }),
    new Lookalike("private"),
  ];
  for (const thrown of others) {
    const error = await toolFailure(thrown);
    expect(error).toMatchObject({ code: codes.tool, message: "Tool failed: next" });
    expect(reportedError(error)).toBeUndefined();
  }
});

it("charges the reported text's UTF-8 bytes against the byte budget like an output", async () => {
  // 20 characters fit in 32 bytes, but their 40 bytes of UTF-8 do not.
  for (const text of ["y".repeat(64), "é".repeat(20)]) {
    let caught: unknown;
    const engine = setup(
      new ToolError(text),
      async (name, { call }) => {
        if (name === "root") {
          return call("next", {});
        }
        caught = await call("next", {}).catch((error: unknown) => error);
        return {};
      },
      undefined,
      { maxBytes: 32 },
    );
    await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.limit });
    expect(caught).toMatchObject({ code: codes.limit });
    expect(reportedError(caught)).toBeUndefined();
    await engine.close();
  }
});

it("an answer over the byte budget fails with limit and no uncertain effect, as an error or an output", async () => {
  const text = "z".repeat(64);
  for (const execute of [() => Promise.reject(new ToolError(text)), () => Promise.resolve({ text })]) {
    const write: HostTool = { contract: { name: "write", description: "", input: schema, output: schema }, execute };
    let caught: unknown;
    const engine = createEngine({
      tasks: inMemoryCatalog([task("root", "write", { maxBytes: 32 })]),
      drivers: {
        test: {
          versions: [1],
          open: (_, __, { call }) =>
            Promise.resolve({
              run: async () => {
                caught = await call("next", {}).catch((error: unknown) => error);
                return {};
              },
              dispose: () => Promise.resolve(),
            }),
          close: () => Promise.resolve(),
        },
      },
      policy: () => true,
      tools: [write],
    });
    const onUncertainEffect = vi.fn();
    const error = await failure(engine.invoke("root", {}, { onUncertainEffect }));
    expect(error.code).toBe(codes.limit);
    expect(caught).toMatchObject({ code: codes.limit });
    expect(reportedError(caught)).toBeUndefined();
    expect(JSON.stringify([error, caught])).not.toContain(text);
    expect(onUncertainEffect).not.toHaveBeenCalled();
    await engine.close();
  }
});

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
