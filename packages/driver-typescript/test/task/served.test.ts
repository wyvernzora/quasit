import { expect, test, vi } from "vitest";

import type { HostTool, JsonObject } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { engineFor } from "../support/served.js";
import { contract, lookup, task } from "../support/tasks.js";

const input = { id: 1 };

function untilCancelled(_: JsonObject, signal: AbortSignal) {
  return new Promise<JsonObject>(resolve => {
    signal.addEventListener("abort", () => {
      resolve(input);
    });
  });
}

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
