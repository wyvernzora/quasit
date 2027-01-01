import { expect, test, vi } from "vitest";

import type { HostTool, JsonObject } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { engineFor } from "../support/served.js";
import { contract, lookup, schema, task } from "../support/tasks.js";

const input = { id: 1 };

function untilCancelled(_: JsonObject, signal: AbortSignal) {
  return new Promise<JsonObject>(resolve => {
    signal.addEventListener("abort", () => {
      resolve(input);
    });
  });
}

test("identical parallel child calls have independent guests and match replies despite reverse completion", async () => {
  const parent = task(
    "root",
    `export default async (input, { tools }) => {
    const first = tools.child(input);
    const second = tools.child(input).then(async reply => { await tools.release(reply); return reply; });
    return { replies: await Promise.all([first, second]) };
  }`,
    {
      tools: [
        { alias: "child", target: "nested" },
        { alias: "release", target: "release-first" },
      ],
    },
  );
  const nested = task(
    "nested",
    `let used = false;
    export default (input, { tools }) => {
      if (used || tools.release) throw Error("shared scope");
      used = true;
      return tools.read(input);
    }`,
    { tools: [lookup], input: schema, output: schema },
  );
  const driver = createTypeScriptDriver();
  const open = vi.spyOn(driver, "open");
  const first = Promise.withResolvers<JsonObject>();
  const both = Promise.withResolvers<undefined>();
  const seen: JsonObject[] = [];
  const released = vi.fn((reply: JsonObject) => {
    first.resolve({ id: 1 });
    return Promise.resolve(reply);
  });
  const engine = engineFor(
    [parent, nested],
    [
      {
        contract,
        async execute(input, signal) {
          seen.push(input);
          if (seen.length === 2) {
            both.resolve(undefined);
          }
          await both.promise;
          // Worker startup order can differ from the order of the two opens.
          const child = open.mock.calls.filter(([, contract]) => contract.name === "nested");
          return signal === child[0]?.[2].signal ? first.promise : { id: 2 };
        },
      },
      { contract: { ...contract, name: "release-first" }, execute: released },
    ],
    driver,
  );
  await expect(engine.invoke("root", { id: 7 })).resolves.toMatchObject({
    output: { replies: [{ id: 1 }, { id: 2 }] },
  });
  expect(released).toHaveBeenCalledExactlyOnceWith({ id: 2 }, expect.any(AbortSignal));
  expect(seen).toEqual([{ id: 7 }, { id: 7 }]);
  const invocations = open.mock.calls.map(([, , invocation]) => invocation);
  expect(new Set(invocations).size).toBe(3);
  // The served engine waits for no report.
  expect(invocations.some(invocation => "drained" in invocation)).toBe(false);
});

test("a child of a saturated parent can call while its sibling holds the parent's last slot", async () => {
  const root = task(
    "root",
    `export default async (input, {tools}) => {
    const [, child] = await Promise.all([tools.hold(input), tools.child(input)]);
    return child;
  }`,
    {
      tools: [
        { alias: "hold", target: "hold" },
        { alias: "child", target: "nested" },
      ],
    },
  );
  const nested = task("nested", "export default (input, {tools}) => tools.read(input)", { tools: [lookup] });
  const release = Promise.withResolvers<JsonObject>();
  const hold = { contract: { ...contract, name: "hold" }, execute: () => release.promise };
  // The sibling finishes only after the child's own call has run.
  const execute = vi.fn<HostTool["execute"]>(input => {
    release.resolve(input);
    return Promise.resolve({ id: 2 });
  });
  const engine = engineFor([root, nested], [hold, { contract, execute }], createTypeScriptDriver(), {
    maxConcurrency: 2,
  });
  await expect(engine.invoke("root", { id: 1 })).resolves.toMatchObject({ output: { id: 2 } });
  expect(execute).toHaveBeenCalledOnce();
});

test("reserves a call before concurrent dispatch and lets the task catch a denied call", async () => {
  const request = `export default async (input, {tools}) => {
    try { await Promise.all([tools.read(input), tools.read(input)]); }
    catch { return input; }
    return tools.read(input);
  }`;
  const execute = vi.fn(untilCancelled);
  const engine = engineFor(
    [task("count", request, { tools: [lookup], limits: { maxToolCalls: 1 } })],
    [{ contract, execute }],
  );
  await expect(engine.invoke("count", input)).resolves.toMatchObject({ output: input });
  expect(execute).toHaveBeenCalledOnce();
});

test("a successful return revokes an unawaited call before its reply can trigger a second effect", async () => {
  const root = task(
    "root",
    `export default (input, { tools }) => {
      tools.read(input).then(reply => tools.read(reply));
      return input;
    }`,
    { tools: [lookup] },
  );
  const execute = vi.fn(untilCancelled);
  const engine = engineFor([root], [{ contract, execute }]);
  await expect(engine.invoke("root", input)).resolves.toMatchObject({ output: input });
  expect(execute).toHaveBeenCalledExactlyOnceWith(input, expect.objectContaining({ aborted: true }));
});
