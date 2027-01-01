import { execFileSync } from "node:child_process";
import { execPath } from "node:process";

import { test } from "vitest";

/** Refuses what a host of the core alone would not have installed. */
const coreAlone = `
  import { registerHooks } from "node:module";
  import assert from "node:assert/strict";
  registerHooks({
    resolve(name, context, next) {
      if (/^(?:@earendil-works\\/|@quasit\\/driver-inference|typescript|yaml|node:sqlite|node:fs)/.test(name))
        throw new Error("Unexpected core dependency " + name);
      return next(name, context);
    }
  });
`;

function runStandalone(program: string) {
  execFileSync(execPath, ["--input-type=module", "-e", coreAlone + program]);
}

test("a standalone host can load the built core with only Ajv and its dependencies", () => {
  runStandalone(`
    const { inMemoryCatalog, inMemoryRunStore, compileSchema } = await import("@quasit/core");
    assert.equal((await inMemoryCatalog([]).snapshot()).tasks.size, 0);
    assert.equal(await inMemoryRunStore().read("missing"), undefined);
    assert.ok(compileSchema({ type: "object" })({}));
  `);
});

test("a standalone host can evaluate a task over a journal of its own, and again without a second effect", () => {
  runStandalone(`
    const { evaluateRun, inMemoryCatalog } = await import("@quasit/core");
    const object = { type: "object" };
    const root = {
      revision: "v1",
      manifest: {
        name: "root", driver: "own", description: "root", input: object, output: object,
        tools: [{ alias: "read", target: "store/get" }],
      },
      artifact: { version: 1, payload: {} },
    };
    const own = {
      versions: [1],
      open: async (_artifact, _contract, invocation) => ({
        run(input) {
          const reply = invocation.call("read", input);
          invocation.drained?.();
          return reply;
        },
        dispose: async () => {},
      }),
      close: async () => {},
    };
    const seen = [];
    const read = {
      contract: { name: "store/get", description: "Read", input: object, output: object },
      execute: async input => {
        seen.push(input);
        return { found: input.id };
      },
    };
    const host = { tasks: inMemoryCatalog([root]), drivers: { own }, tools: [read], policy: () => true };
    const records = new Map();
    const evaluate = () => {
      const steps = Array.from(records, ([position, { name }]) => [position, { ...JSON.parse(name), name }]);
      const journal = {
        saved: new Map(steps),
        name: step => JSON.stringify(step),
        async record(position, name, _step, write) {
          const at = Date.now();
          if (!records.has(position)) records.set(position, { name, body: JSON.stringify({ ...(await write(at)), at }) });
          return JSON.parse(records.get(position).body);
        },
      };
      return evaluateRun(host, { task: "root", input: { id: 7 } }, journal).result;
    };
    assert.deepEqual(await evaluate(), { found: 7 });
    const kinds = Array.from(records.values(), ({ name }) => JSON.parse(name).kind);
    assert.deepEqual(kinds, ["open", "enter", "open", "result", "close"]);
    assert.deepEqual(await evaluate(), { found: 7 });
    assert.equal(records.size, 5);
    assert.deepEqual(seen, [{ id: 7 }]);
  `);
});
