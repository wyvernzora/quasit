import { expect, test, vi } from "vitest";

import type { HostTool } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { evaluate, outline } from "../support/journal.js";
import { contract, engineFor, lookup, task } from "../support/tasks.js";

const tools = [lookup];

/** A tool that answers with its input, and what it was called with. */
function reader() {
  const ran: unknown[] = [];
  const execute: HostTool["execute"] = input => {
    ran.push(input.id);
    return Promise.resolve(input);
  };
  return { ran, host: [{ contract, execute }] };
}

test.each([
  ["one after another", "[await tools.read({ id: 1 }), await tools.read({ id: 2 })]"],
  ["together", "await Promise.all([tools.read({ id: 1 }), tools.read({ id: 2 })])"],
])("a task that makes two calls %s is evaluated to its end", async (_, replies) => {
  const { ran, host } = reader();
  const root = task("root", `export default async (_, { tools }) => ({ replies: ${replies} })`, { tools });
  const { output } = await evaluate([root], host);
  expect(output).toEqual({ replies: [{ id: 1 }, { id: 2 }] });
  expect(ran).toEqual([1, 2]);
});

test.each([
  ["at once", "", []],
  ["after a reply", "await tools.read({ id: 1 });", [1]],
])("a call that a task leaves behind as it returns %s never runs", async (_, before, expected) => {
  const { ran, host } = reader();
  const source = `export default async (_, { tools }) => { ${before} void tools.read({ id: 9 }); return { early: true }; }`;
  const { output } = await evaluate([task("root", source, { tools })], host);
  expect(output).toEqual({ early: true });
  expect(ran).toEqual(expected);
});

test("a call that a task leaves behind as it returns another's reply never runs", async () => {
  const { ran, host } = reader();
  const source = `export default async (_, { tools }) => {
    const r = id => tools.read({ id });
    return new Promise(resolve => {
      r(1).then(resolve);
      r(9).then(resolve);
    });
  };`;
  const { output } = await evaluate([task("root", source, { tools })], host);
  expect(output).toEqual({ id: 1 });
  expect(ran).not.toContain(9);
});

test("a module that awaits before its default export is evaluated to its end", async () => {
  const { host } = reader();
  const source = "const id = await Promise.resolve(3); export default (_, { tools }) => tools.read({ id })";
  const { output } = await evaluate([task("root", source, { tools })], host);
  expect(output).toEqual({ id: 3 });
});

test("the journal holds a nested task's calls between its open and its close", async () => {
  const { host } = reader();
  const nested = task("nested", "export default (_, { tools }) => tools.read({ id: 1 })", { tools });
  const source = `export default async (_, { tools }) => {
    const [child, own] = await Promise.all([tools.child({}), tools.read({ id: 2 })]);
    return { child, own };
  }`;
  const root = task("root", source, { tools: [{ alias: "child", target: "nested" }, lookup] });
  const { output, records } = await evaluate([root, nested], host);
  expect(output).toEqual({ child: { id: 1 }, own: { id: 2 } });
  expect(outline(records)).toEqual([
    "open 0",
    "enter 0",
    // Both calls were issued before either began.
    "open 0/0",
    "open 0/1",
    "result 0/1",
    "enter 0/0",
    "open 0/0/0",
    "result 0/0/0",
    "close 0/0",
    "close 0",
  ]);
});

// Eleven evaluations, each with a worker of its own.
test("a repeated task makes only the calls that its journal has no result of", { timeout: 45_000 }, async () => {
  const source = `export default async (_, { tools }) => {
    const first = await tools.read({ id: 1 });
    return { replies: [first, ...await Promise.all([tools.read({ id: 2 }), tools.read({ id: 3 })])] };
  }`;
  const root = task("root", source, { tools });
  const { output, records } = await evaluate([root], reader().host);
  expect(output).toEqual({ replies: [{ id: 1 }, { id: 2 }, { id: 3 }] });
  expect(records).toHaveLength(9);
  for (let saved = records.length; saved >= 0; saved--) {
    const { ran, host } = reader();
    const again = await evaluate([root], host, records.slice(0, saved));
    expect(again.output).toEqual(output);
    const answered = records.slice(0, saved).filter(({ name }) => name.includes('"kind":"result"')).length;
    expect(ran).toEqual([1, 2, 3].slice(answered));
    expect(outline(again.records)).toEqual(outline(records));
  }
});

test("a task's clock stands at the time that its call was issued, in every evaluation", async () => {
  const source = "export default () => ({ now: Date.now() })";
  const root = task(
    "root",
    "export default async (_, { tools }) => ({ now: Date.now(), child: await tools.child({}) })",
    {
      tools: [{ alias: "child", target: "child" }],
    },
  );
  const tasks = [root, task("child", source)];
  const { output, records } = await evaluate(tasks, []);
  expect(outline(records).slice(0, 4)).toEqual(["open 0", "enter 0", "open 0/0", "enter 0/0"]);
  const [ofRoot, , ofChild] = records.map(({ body }) => (JSON.parse(body) as { at: number }).at);
  expect(output).toEqual({ now: ofRoot, child: { now: ofChild } });
  // All but the two closes, so that both tasks run again and record how they end.
  const again = await evaluate(tasks, [], records.slice(0, 4));
  expect(again.output).toEqual(output);
});

test("a served task is given nothing to report to, and finishes", async () => {
  const { host } = reader();
  const driver = createTypeScriptDriver();
  const open = vi.spyOn(driver, "open");
  const root = task("root", "export default (_, { tools }) => tools.read({ id: 1 })", { tools });
  await expect(engineFor([root], host, driver).invoke("root", {})).resolves.toMatchObject({ output: { id: 1 } });
  expect(open.mock.calls[0]?.[2]).not.toHaveProperty("drained");
});
