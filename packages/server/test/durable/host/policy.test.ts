import { expect, it } from "vitest";

import { recordedPolicy } from "../../../src/durable/host/policy.js";
import { taskOf, toolOf } from "../../support/durable/graph.js";

const root = taskOf("root");
const step = taskOf("step");
const open = { callerRevision: root.revision, alias: "open", target: "kv/get", allowed: true };
const policy = recordedPolicy([
  open,
  { ...open, alias: "shut", allowed: false },
  { ...open, callerRevision: step.revision, allowed: false },
  { ...open, alias: "write", target: "kv/set" },
]);
const read = { kind: "host", contract: toolOf("kv/get").contract } as const;

it("grants a binding by the decision for its own caller and alias", () => {
  expect(policy(root, { alias: "open", target: "kv/get" }, read)).toBe(true);
  expect(policy(root, { alias: "shut", target: "kv/get" }, read)).toBe(false);
  expect(policy(step, { alias: "open", target: "kv/get" }, read)).toBe(false);
});

it("grants nothing that was not decided, or decided for another target", () => {
  expect(policy(root, { alias: "other", target: "kv/get" }, read)).toBe(false);
  expect(policy(root, { alias: "open", target: "kv/list" }, read)).toBe(false);
});

it("grants no tool that writes, whatever was decided", () => {
  const write = { kind: "host", contract: toolOf("kv/set").contract } as const;
  expect(policy(root, { alias: "write", target: "kv/set" }, write)).toBe(false);
  const task = { kind: "task", revision: step.revision, contract: write.contract } as const;
  expect(policy(root, { alias: "write", target: "kv/set" }, task)).toBe(true);
});
