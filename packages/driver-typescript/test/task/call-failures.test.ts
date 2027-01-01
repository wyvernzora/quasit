import { setImmediate } from "node:timers/promises";

import { expect, test } from "vitest";

import { codes, ToolError, type HostTool, type TaskManifest } from "@quasit/core";

import { callsOf } from "../../../core/test/support/recording/observations.js";
import { evaluatorFor } from "../support/evaluation.js";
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
  const { tools, entered } = hosts();
  const { start } = evaluatorFor([root, ...children], tools);
  const invoke = (signal?: AbortSignal) => start("root", {}, signal && { signal }).result;
  return { invoke, start, entered };
}

test("Promise.allSettled returns the other results and the failed call's code, and the journal shows who failed", async () => {
  const { start } = setup(`
    const settled = await Promise.allSettled([tools.echo({ id: 1 }), tools.bad({}), tools.echo({ id: 3 })]);
    return { results: settled.map(r => r.status === "fulfilled" ? r.value : { status: r.status, code: r.reason.code }) };
  `);
  const { result, records } = start("root", {});
  await expect(result).resolves.toEqual({
    results: [{ id: 1 }, { status: "rejected", code: codes.invalid }, { id: 3 }],
  });
  const outcomes = callsOf(records).map(({ issue, answer }) => [issue.step.subject.target, answer?.body.status]);
  expect(outcomes).toEqual([
    ["root", "succeeded"],
    ["echo", "succeeded"],
    ["bad", "failed"],
    ["echo", "succeeded"],
  ]);
});

test("a task that catches a reported error sees only its code", async () => {
  const { invoke } = setup(`
    try { await tools.report({}); return {}; } catch (e) {
      const seen = Object.getOwnPropertyNames(e).map(key => [key, String(e[key])]);
      return { code: e.code, seen: JSON.stringify([...seen, String(e), String(e.cause), e.stack]) };
    }
  `);
  const output = await invoke();
  expect(output.code).toBe(codes.tool);
  expect(output.seen).not.toContain("report-marker");
  expect(output.seen).not.toContain("closed");
});

test.each([
  ["await", codes.timeout, "await tools.slow({}); return {};"],
  ["Promise.all", codes.invalid, "await Promise.all([tools.read({ id: 1 }), tools.bad({})]); return {};"],
])("a failure that leaves the task through %s fails it with the same code, %s", async (_, code, body) => {
  await expect(setup(body).invoke()).rejects.toMatchObject({ code });
});

test.each([
  "throw { code: e.code };",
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
  await expect(invoke()).resolves.toEqual({ late: codes.tool });
});

test("a promise derived from a failed call without a rejection handler fails the task, though the call is caught", async () => {
  const { invoke } = setup(
    "const p = tools.boom({}); await tools.gate({}); p.then(x => x); p.catch(() => {}); return {};",
  );
  await expect(invoke()).rejects.toMatchObject({ code: codes.tool });
});

const caught = "try { await tools.hang({}); return {}; } catch (e) { return { caught: e.code }; }";

test("the task's own timeout cannot be caught", async () => {
  const { invoke } = setup(caught, { limits: { timeoutMs: 500 } });
  await expect(invoke()).rejects.toMatchObject({ code: codes.timeout });
});

test("cancelling the run cannot be caught", async () => {
  const { invoke, entered } = setup(caught);
  const controller = new AbortController();
  const running = invoke(controller.signal);
  await entered;
  controller.abort();
  await expect(running).rejects.toMatchObject({ code: codes.cancelled });
});
