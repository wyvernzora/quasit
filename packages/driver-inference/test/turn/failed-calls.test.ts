import { expect, onTestFinished, test, vi } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call, type Context } from "@earendil-works/pi-ai";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  compileSchema,
  QuasitError,
  ToolError,
  type HostTool,
  type Invocation,
  type RunEvent,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";

import { createBudget } from "../../src/turn/budget.js";
import { defaults } from "../../src/driver/limits.js";
import type { Turn } from "../../src/driver/runtime.js";
import { createTools } from "../../src/turn/tools/loadout.js";
import { config, setup, tool } from "../support/fixture.js";
import { answer, classifier, output, query, submit } from "../support/engine.js";

const object = { type: "object" };
const reported = "Ticket 7 is closed. Look up an open ticket instead.";
const generic = (code: string) => `Tool failed (${code}). Its outcome may be unknown.`;

/** A task of the fake driver: `slow` waits for its own timeout, `bad` answers off-contract, `relay` rethrows. */
function child(name: string, tools: TaskRevision["manifest"]["tools"] = []): TaskRevision {
  const limits = name === "slow" ? { timeoutMs: 500 } : undefined;
  return {
    revision: "v1",
    manifest: { name, description: name, driver: "fake", input: object, output, tools, ...(limits && { limits }) },
    artifact: { version: 1, payload: {} },
  };
}

const fake: TaskDriver = {
  versions: [1],
  close: () => Promise.resolve(),
  open: (_, contract, invocation) =>
    Promise.resolve({
      async run() {
        if (contract.name === "relay") {
          return invocation.call("deny", {});
        }
        if (contract.name === "bad") {
          return { category: "unknown" };
        }
        await new Promise(resolve => {
          invocation.signal.addEventListener("abort", resolve);
        });
        return answer;
      },
      dispose: () => Promise.resolve(),
    }),
};

function host(name: string, execute: HostTool["execute"]): HostTool {
  return { contract: { name, description: name, input: object, output: object }, execute };
}

/** The classifier may call `first`, `second` and the three child tasks. */
async function engineWith(first: HostTool["execute"], limits?: TaskRevision["manifest"]["limits"]) {
  const { runtime, provider } = await setup();
  const aliases = ["first", "second", "slow", "bad", "relay"];
  const classify: TaskRevision = {
    ...classifier,
    manifest: {
      ...classifier.manifest,
      tools: aliases.map(alias => ({ alias, target: alias })),
      ...(limits && { limits }),
    },
  };
  const second = vi.fn(() => Promise.resolve({ ticket: 8 }));
  const deny = () => Promise.reject(new ToolError("relay-marker: private to the relay"));
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([
      classify,
      child("slow"),
      child("bad"),
      child("relay", [{ alias: "deny", target: "deny" }]),
    ]),
    drivers: { inference: runtime, fake },
    tools: [host("first", first), host("second", second), host("deny", deny)],
    policy: () => true,
    history: { store, capture: () => true },
  });
  onTestFinished(() => engine.close());
  return { engine, provider, store, second };
}

/** The tool results the model was given before it answered with `reply`. */
function reading(results: string[], reply: ReturnType<typeof message>) {
  return (context: Context) => {
    const last = context.messages.at(-1);
    if (last?.role === "toolResult") {
      results.push((last.isError ? "error: " : "") + last.content.map(c => (c.type === "text" ? c.text : "")).join(""));
    }
    return reply;
  };
}

function finishes(events: readonly RunEvent[] = []) {
  const names = new Map<string, string>();
  const ended: Record<string, unknown>[] = [];
  for (const event of events) {
    if (event.type === "started") {
      names.set(event.invocationId, event.name);
    }
    if (event.type === "finished") {
      const { status, error, errorText } = event;
      ended.push({
        name: names.get(event.invocationId),
        status,
        ...(error && { error }),
        ...(errorText && { errorText }),
      });
    }
  }
  return ended;
}

test("a reported error goes back to the model, which calls another tool and submits", async () => {
  const { engine, provider, store, second } = await engineWith(() => Promise.reject(new ToolError(reported)));
  const results: string[] = [];
  provider.setResponses([
    message(call("first", {})),
    reading(results, message(call("second", {}))),
    reading(results, submit()),
  ]);
  const { runId, output: result } = await engine.invoke("classify", query);
  expect(result).toEqual(answer);
  expect(results).toEqual(["error: " + reported, JSON.stringify({ ticket: 8 })]);
  expect(second).toHaveBeenCalledOnce();
  const trace = await store.read(runId);
  expect(trace?.status).toBe("succeeded");
  expect(finishes(trace?.events)).toEqual([
    { name: "first", status: "failed", error: codes.tool, errorText: reported },
    { name: "second", status: "succeeded" },
    { name: "classify", status: "succeeded" },
  ]);
});

test("any other throw gives the model one line with the code and none of its message", async () => {
  const { engine, provider } = await engineWith(() => Promise.reject(new Error("private-marker")));
  const results: string[] = [];
  provider.setResponses([message(call("first", {})), reading(results, submit())]);
  await expect(engine.invoke("classify", query)).resolves.toMatchObject({ output: answer });
  expect(results).toEqual(["error: " + generic(codes.tool)]);
});

test("a failed child task gives the model its code alone, and the model can still submit", async () => {
  const { engine, provider, store } = await engineWith(() => Promise.resolve({}));
  const results: string[] = [];
  provider.setResponses([
    message(call("slow", {})),
    reading(results, message(call("bad", {}))),
    reading(results, message(call("relay", {}))),
    reading(results, submit()),
  ]);
  const { runId } = await engine.invoke("classify", query);
  expect(results).toEqual([codes.timeout, codes.invalid, codes.tool].map(code => "error: " + generic(code)));
  const trace = await store.read(runId);
  expect(JSON.stringify(trace?.events.filter(e => e.type !== "finished" || e.errorText === undefined))).not.toContain(
    "relay-marker",
  );
  expect(finishes(trace?.events)).toContainEqual({
    name: "deny",
    status: "failed",
    error: codes.tool,
    errorText: "relay-marker: private to the relay",
  });
});

test("a call the engine refuses with limit while the task is alive goes back to the model", async () => {
  const { engine, provider, second } = await engineWith(() => Promise.resolve({}), { maxToolCalls: 1 });
  const results: string[] = [];
  provider.setResponses([
    message(call("first", {})),
    reading(results, message(call("second", {}))),
    reading(results, submit()),
  ]);
  await expect(engine.invoke("classify", query)).resolves.toMatchObject({ output: answer });
  expect(results).toEqual(["{}", "error: " + generic(codes.limit)]);
  expect(second).not.toHaveBeenCalled();
});

test.each(["timeout", "cancel"])("the task's own end while a tool runs still ends it (%s)", async end => {
  const entered = Promise.withResolvers<undefined>();
  const hang = vi.fn<HostTool["execute"]>(
    (_, signal) =>
      new Promise((_, reject) => {
        entered.resolve(undefined);
        // A late reported error cannot revive the ended turn.
        signal.addEventListener("abort", () => {
          reject(new ToolError(reported));
        });
      }),
  );
  // The faux model calls the tool at once. The timeout only has to outlast that first response.
  const { engine, provider } = await engineWith(hang, end === "timeout" ? { timeoutMs: 1000 } : undefined);
  provider.setResponses([message(call("first", {})), submit()]);
  const controller = new AbortController();
  const running = engine.invoke("classify", query, { signal: controller.signal });
  if (end === "cancel") {
    await entered.promise;
    controller.abort();
  }
  await expect(running).rejects.toMatchObject({ code: end === "timeout" ? codes.timeout : codes.cancelled });
  expect(hang).toHaveBeenCalledOnce();
  expect(provider.state.callCount).toBe(1);
});

test("a model that calls a failing tool on every turn stops at the driver's turn limit", async () => {
  const { runtime, provider } = await setup({ limits: { maxTurns: 4 } });
  const failing = vi.fn(() => Promise.reject(new ToolError(reported)));
  const engine = createEngine({
    tasks: inMemoryCatalog([
      { ...classifier, manifest: { ...classifier.manifest, tools: [{ alias: "first", target: "first" }] } },
    ]),
    drivers: { inference: runtime },
    tools: [host("first", failing)],
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  provider.setResponses(Array.from({ length: 10 }, () => message(call("first", {}))));
  await expect(engine.invoke("classify", query)).rejects.toMatchObject({ code: codes.limit });
  expect(failing).toHaveBeenCalledTimes(4);
  expect(provider.state.callCount).toBe(4);
});

test("a direct run gives the model a reported error's text and only the code for any other throw", async () => {
  const { runtime, provider } = await setup();
  const results: string[] = [];
  provider.setResponses([
    message(call("lookup", { kind: "reported" })),
    reading(results, message(call("lookup", { kind: "other" }))),
    reading(results, message("done")),
  ]);
  const lookup = tool(args => {
    throw args.kind === "reported" ? new ToolError(reported) : new Error("private-marker");
  });
  await expect(runtime.run({ ...config, prompt: "go", tools: [lookup] })).resolves.toMatchObject({ text: "done" });
  expect(results).toEqual(["error: " + reported, "error: " + generic(codes.tool)]);
});

test("a direct run reports only a ToolError thrown by the tool itself, never one wrapped in another error", async () => {
  const { runtime, provider } = await setup();
  const results: string[] = [];
  provider.setResponses([
    message(call("lookup", { kind: "wrapped" })),
    reading(results, message(call("lookup", { kind: "bare" }))),
    reading(results, message("done")),
  ]);
  const lookup = tool(args => {
    if (args.kind === "bare") {
      throw new ToolError(reported);
    }
    throw new QuasitError(codes.tool, "private", { cause: new ToolError("nested-only") });
  });
  await expect(runtime.run({ ...config, prompt: "go", tools: [lookup] })).resolves.toMatchObject({ text: "done" });
  expect(results).toEqual(["error: " + generic(codes.tool), "error: " + reported]);
  expect(results.join()).not.toContain("nested");
});

test("the model receives the exact full text of a report at the cap, from an engine call or a direct run", async () => {
  const long = "Ticket 7 is closed. ".repeat(60).slice(0, 1024);
  const { engine, provider } = await engineWith(() => Promise.reject(new ToolError(long)));
  const results: string[] = [];
  provider.setResponses([message(call("first", {})), reading(results, submit())]);
  await expect(engine.invoke("classify", query)).resolves.toMatchObject({ output: answer });
  const direct = await setup();
  direct.provider.setResponses([message(call("lookup", {})), reading(results, message("done"))]);
  const lookup = tool(() => {
    throw new ToolError(long);
  });
  await expect(direct.runtime.run({ ...config, prompt: "go", tools: [lookup] })).resolves.toMatchObject({
    text: "done",
  });
  expect(results).toEqual(["error: " + long, "error: " + long]);
});

/** One tool call prepared the way Pi prepares it, for a turn whose end `call` may bring about. */
function preparedCall(turn: Pick<Turn, "signal" | "invocation" | "call">) {
  const update = vi.fn();
  const full: Turn = { prompt: "go", checkDeadline: () => undefined, update, ...turn };
  const budget = createBudget(defaults, update, () => undefined);
  const bound = { ...tool(() => ({})), validate: compileSchema(object, "/input") };
  const validators = new Map([["lookup", bound.validate]]);
  const loadout = createTools({
    options: { ...config, tools: [bound] },
    validators,
    turn: full,
    budget,
    finish: () => undefined,
  });
  const request = call("lookup", {});
  loadout.inspect(message(request));
  return { execute: () => loadout.tools[0]?.execute(request.id), update };
}

test.each(["turn", "invocation"])("a call that fails as the %s's signal aborts ends the turn", async which => {
  const turnEnd = new AbortController();
  const invocationEnd = new AbortController();
  const invocation = { signal: invocationEnd.signal } as Invocation;
  const { execute, update } = preparedCall({
    signal: turnEnd.signal,
    invocation,
    call: () => {
      (which === "turn" ? turnEnd : invocationEnd).abort();
      return Promise.reject(new ToolError(reported));
    },
  });
  await expect(execute()).resolves.toMatchObject({ terminate: true });
  expect(update).toHaveBeenLastCalledWith({ type: "tool", name: "lookup", status: "failed" });
});

test("a call that fails while its turn is alive goes back to the model", async () => {
  const { execute, update } = preparedCall({
    signal: new AbortController().signal,
    call: () => Promise.reject(new ToolError(reported)),
  });
  await expect(execute()).rejects.toThrow(new Error(reported));
  expect(update).toHaveBeenLastCalledWith({ type: "tool", name: "lookup", status: "failed" });
});
