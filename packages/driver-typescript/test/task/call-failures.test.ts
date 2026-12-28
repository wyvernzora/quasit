import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  ToolError,
  type HostTool,
  type InvokeOptions,
  type JsonObject,
  type TaskManifest,
} from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { contract, schema, task } from "../support/tasks.js";

const object = { type: "object" };
const children = [
  task("slow", "export default (input, {tools}) => tools.hang(input)", {
    tools: [{ alias: "hang", target: "store/hang" }],
    limits: { timeoutMs: 100 },
  }),
  task("bad", "export default () => ({ id: 'wrong' })", { output: schema }),
  task("echo", "export default input => input"),
];
const grants = ["slow", "bad", "echo"].map(alias => ({ alias, target: alias }));
grants.push(...["read", "hang", "boom", "gate", "report"].map(alias => ({ alias, target: "store/" + alias })));

/** `gate` answers only after `boom` has failed and its failure has had time to reach the guest. */
function hosts() {
  const thrown = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const host = (name: string, execute: HostTool["execute"]): HostTool => ({
    contract: { ...contract, name: "store/" + name, input: object, output: object },
    execute,
  });
  const tools = [
    host("read", input => Promise.resolve(input)),
    host(
      "hang",
      (_, signal) =>
        new Promise(resolve => {
          entered.resolve(undefined);
          signal.addEventListener("abort", () => {
            resolve({});
          });
        }),
    ),
    host("boom", () => {
      thrown.resolve(undefined);
      return Promise.reject(new Error("secret-marker"));
    }),
    host("report", () => Promise.reject(new ToolError("report-marker: ticket 7 is closed"))),
    host("gate", async input => {
      await thrown.promise;
      await setImmediate();
      return input;
    }),
  ];
  return { tools, entered: entered.promise };
}

function setup(body: string, options: Partial<TaskManifest> = {}) {
  const root = task("root", `export default async (input, {tools}) => { ${body} }`, { tools: grants, ...options });
  const store = inMemoryRunStore();
  const { tools, entered } = hosts();
  const engine = createEngine({
    tasks: inMemoryCatalog([root, ...children]),
    drivers: { typescript: createTypeScriptDriver() },
    policy: () => true,
    tools,
    history: { store },
  });
  onTestFinished(() => engine.close());
  const invoke = (input: JsonObject = {}, options?: InvokeOptions) => engine.invoke("root", input, options);
  return { invoke, store, entered };
}

test("Promise.allSettled returns the other results and the failed call's code, and history shows who failed", async () => {
  const { invoke, store } = setup(`
    const settled = await Promise.allSettled([tools.echo({ id: 1 }), tools.bad({}), tools.echo({ id: 3 })]);
    return { results: settled.map(r => r.status === "fulfilled" ? r.value : { status: r.status, code: r.reason.code }) };
  `);
  const { runId, output } = await invoke();
  expect(output).toEqual({ results: [{ id: 1 }, { status: "rejected", code: codes.invalid }, { id: 3 }] });
  const trace = await store.read(runId);
  const names = new Map<string, string>();
  const outcomes: [string | undefined, string][] = [];
  for (const event of trace?.events ?? []) {
    if (event.type === "started") {
      names.set(event.invocationId, event.name);
    }
    if (event.type === "finished") {
      outcomes.push([names.get(event.invocationId), event.status]);
    }
  }
  expect(outcomes.toSorted()).toEqual([
    ["bad", "failed"],
    ["echo", "succeeded"],
    ["echo", "succeeded"],
    ["root", "succeeded"],
  ]);
  expect(trace).toMatchObject({ status: "succeeded" });
});

const failing = [
  ["slow", codes.timeout],
  ["bad", codes.invalid],
  ["boom", codes.tool],
] as const;

test.each(failing)("a task catches the failure of %s and reads its code %s", async (alias, code) => {
  const { invoke } = setup("try { await tools[input.alias]({}); return {}; } catch (e) { return { code: e.code }; }");
  await expect(invoke({ alias })).resolves.toMatchObject({ output: { code } });
});

test("a task that catches a reported error sees only its code", async () => {
  const { invoke } = setup(`
    try { await tools.report({}); return {}; } catch (e) {
      const seen = Object.getOwnPropertyNames(e).map(key => [key, String(e[key])]);
      return { code: e.code, seen: JSON.stringify([...seen, String(e), String(e.cause), e.stack]) };
    }
  `);
  const { output } = await invoke();
  expect(output.code).toBe(codes.tool);
  expect(output.seen).not.toContain("report-marker");
  expect(output.seen).not.toContain("closed");
});

const uncaught = {
  await: "await tools[input.alias]({}); return {};",
  all: "await Promise.all([tools.read({ id: 1 }), tools[input.alias]({})]); return {};",
  rethrow: "try { await tools[input.alias]({}); } catch (e) { throw e; } return {};",
};
test.each(failing.flatMap(([alias, code]) => Object.keys(uncaught).map(mode => [alias, code, mode] as const)))(
  "an uncaught failure of %s fails the task with %s (%s)",
  async (alias, code, mode) => {
    const { invoke } = setup(uncaught[mode as keyof typeof uncaught]);
    await expect(invoke({ alias })).rejects.toMatchObject({ code });
  },
);

test("throwing a new error after catching a failure fails the task as internal", async () => {
  const { invoke } = setup("try { await tools.slow({}); } catch { throw new Error('mine'); }");
  await expect(invoke()).rejects.toMatchObject({ code: codes.internal });
});

test.each([
  "throw { code: e.code };",
  "throw Object.assign(new Error('Tool failed'), { code: e.code });",
  "throw Object.create(Object.getPrototypeOf(e), Object.getOwnPropertyDescriptors(e));",
])("a forged failure fails as internal: %s", async forgery => {
  const { invoke } = setup(
    `try { await tools.slow({}); } catch (e) { if (e.code === "timeout") ${forgery} } return {};`,
  );
  await expect(invoke()).rejects.toMatchObject({ code: codes.internal });
});

test.each([
  `Error.prototype.code = "timeout"; globalThis.Error = function () { return { code: "timeout" }; };`,
  "WeakMap.prototype.has = WeakSet.prototype.has = Map.prototype.has = () => true; Map.prototype.get = () => 0;",
  `const define = Object.defineProperty;
   Object.defineProperty = (o, k, d) => define(o, k, { ...d, value: "timeout" }); Object.freeze = o => o;`,
  `Object.defineProperty(Object.prototype, "code", { get: () => "timeout", configurable: true });
   Object.defineProperty(Error, Symbol.hasInstance, { value: () => true });`,
  `const then = Promise.prototype.then;
   Promise.prototype.then = function (f, r) { return then.call(this, f, () => r?.({ code: "timeout" })); };`,
])("tampering with globals changes no outcome: %s", async tamper => {
  const forged = setup(`${tamper} try { await tools.slow({}); } catch {} throw { code: "timeout" };`);
  await expect(forged.invoke()).rejects.toMatchObject({ code: codes.internal });
  const genuine = setup(`${tamper} await tools.slow({}); return {};`);
  await expect(genuine.invoke()).rejects.toMatchObject({ code: codes.timeout });
  const unobserved = setup(`${tamper} tools.boom({}); await tools.gate({}); return {};`);
  await expect(unobserved.invoke()).rejects.toMatchObject({ code: codes.tool });
});

test("a failed call nobody awaits fails the task with its code", async () => {
  const { invoke } = setup("tools.boom({}); await tools.gate({}); return {};");
  await expect(invoke()).rejects.toMatchObject({ code: codes.tool });
});

test("a task that throws its own error fails as internal even with a failed call unhandled", async () => {
  const { invoke } = setup("tools.boom({}); await tools.gate({}); throw new Error('own');");
  await expect(invoke()).rejects.toMatchObject({ code: codes.internal });
});

test("a failed call awaited late inside try is handled", async () => {
  const { invoke } = setup(`
    const pending = tools.boom({});
    await tools.gate({});
    try { await pending; return {}; } catch (e) { return { late: e.code }; }
  `);
  await expect(invoke()).resolves.toMatchObject({ output: { late: codes.tool } });
});

test("a promise derived from a failed call without a rejection handler fails the task, though the call is caught", async () => {
  const { invoke } = setup(
    "const p = tools.boom({}); await tools.gate({}); p.then(x => x); p.catch(() => {}); return {};",
  );
  await expect(invoke()).rejects.toMatchObject({ code: codes.tool });
});

test("a handler attached after the task returned, by work it had already queued, counts", async () => {
  const body = (chain: string) => `const p = tools.boom({}); await tools.gate({}); ${chain} return {};`;
  const handled = setup(body("Promise.resolve().then(() => {}).then(() => {}).then(() => p.catch(() => {}));"));
  await expect(handled.invoke()).resolves.toMatchObject({ output: {} });
  const unhandled = setup(body(""));
  await expect(unhandled.invoke()).rejects.toMatchObject({ code: codes.tool });
});

const caught = "try { await tools.hang({}); return {}; } catch (e) { return { caught: e.code }; }";

test("the task's own timeout cannot be caught", async () => {
  const { invoke } = setup(caught, { limits: { timeoutMs: 500 } });
  await expect(invoke()).rejects.toMatchObject({ code: codes.timeout });
});

test("cancelling the run cannot be caught", async () => {
  const { invoke, entered } = setup(caught);
  const controller = new AbortController();
  const running = invoke({}, { signal: controller.signal });
  await entered;
  controller.abort();
  await expect(running).rejects.toMatchObject({ code: codes.cancelled });
});

test("no text from a failed host tool reaches the guest", async () => {
  const { invoke } = setup(`
    try { await tools.boom({}); } catch (e) {
      const own = [...Object.getOwnPropertyNames(e), ...Object.keys(e)].map(key => [key, String(e[key])]);
      return { code: e.code, text: JSON.stringify([String(e), e.stack, own]) };
    }`);
  const { output } = await invoke();
  expect(JSON.stringify(output)).not.toContain("secret-marker");
  expect(output).toMatchObject({ code: codes.tool });
  expect(output.text).toContain("Tool failed");
});

test("after a caught failure the task calls again, and the failed call counted against the budget", async () => {
  const { invoke } = setup(
    `try { await tools.boom({}); } catch {}
    const first = await tools.read({ id: 1 });
    try { await tools.read({ id: 2 }); return { first }; } catch (e) { return { first, next: e.code }; }`,
    { limits: { maxToolCalls: 2 } },
  );
  await expect(invoke()).resolves.toMatchObject({ output: { first: { id: 1 }, next: codes.limit } });
});
