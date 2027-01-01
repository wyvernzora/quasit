import { expect, test } from "vitest";

import { type SavedTool, toolEdits } from "../../src/draft/task-values.js";

const expected = { input: { type: "object" }, output: {} };
const toolOf = (alias: string, kind: "task" | "builtin" | "unresolved", given: Partial<SavedTool> = {}): SavedTool => ({
  ...{ alias, link: { spelling: "ops/" + alias, target: { kind, id: alias + "-id" } }, ...given },
});

test("a grant leaves the other tools with their links, what they pin and what they expect", () => {
  const held = [toolOf("notify", "task", { expected, with: { to: "ops" } }), toolOf("gone", "unresolved")];
  expect(toolEdits(held, [...held, toolOf("get", "builtin", { with: { namespace: "a" } })])).toEqual([
    { alias: "notify", retain: "notify", expected, with: { to: "ops" } },
    { alias: "gone", retain: "gone" },
    { alias: "get", select: "ops/get", with: { namespace: "a" } },
  ]);
});

test("an alias that leads elsewhere now is linked anew", () => {
  expect(toolEdits([toolOf("gone", "unresolved")], [toolOf("gone", "task")])).toEqual([
    { alias: "gone", select: "ops/gone" },
  ]);
});
