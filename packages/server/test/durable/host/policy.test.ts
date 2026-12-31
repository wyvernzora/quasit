import { expect, it } from "vitest";

import { recordedPolicy } from "../../../src/durable/host/policy.js";
import { taskOf, toolOf } from "../../support/durable/graph.js";

const root = taskOf("root");
const step = taskOf("step");
const open = { callerRevision: root.revision, alias: "open", target: "kv/get", allowed: true };
const hosts = ["kv/get", "kv/set", "own/tool"];
const recorded = {
  hosts,
  grants: [
    open,
    { ...open, alias: "shut", allowed: false },
    { ...open, callerRevision: step.revision, allowed: false },
    { ...open, alias: "write", target: "kv/set" },
    { ...open, alias: "own", target: "own/tool" },
    { ...open, alias: "remote", target: "a/tool" },
  ],
};
const policy = recordedPolicy(recorded, { isTest: false });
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

it("grants a tool that writes only to a run that is no test, and only if it is the server's", () => {
  const binding = { alias: "write", target: "kv/set" };
  const write = { kind: "host", contract: toolOf("kv/set").contract } as const;
  const inTest = recordedPolicy(recorded, { isTest: true });
  expect(policy(root, binding, write)).toBe(true);
  expect(inTest(root, binding, write)).toBe(false);
  expect(recordedPolicy({ ...recorded, hosts: [] }, { isTest: false })(root, binding, write)).toBe(false);
  const task = { kind: "task", revision: step.revision, contract: write.contract } as const;
  expect(inTest(root, binding, task)).toBe(true);
});

it("grants no tool of the server's own that is not registered, whatever was decided", () => {
  const own = { kind: "host", contract: toolOf("own/tool").contract } as const;
  expect(policy(root, { alias: "own", target: "own/tool" }, own)).toBe(false);
  const remote = { kind: "host", contract: toolOf("a/tool").contract } as const;
  expect(policy(root, { alias: "remote", target: "a/tool" }, remote)).toBe(true);
});

it("lets a stand-in for a tool of a lost source be bound by the pins of its binding alone", () => {
  const lenient = recordedPolicy(
    {
      hosts: [],
      grants: [{ ...open, alias: "decided", target: "away/tool", allowed: false }],
      lost: [
        { name: "away", status: "unavailable" },
        { name: "kv", status: "unavailable" },
      ],
    },
    { isTest: true },
  );
  const away = { kind: "host", contract: toolOf("away/tool").contract } as const;
  expect(lenient(root, { alias: "any", target: "away/tool" }, away)).toBe(true);
  expect(lenient(root, { alias: "decided", target: "away/tool" }, away)).toBe(false);
  expect(lenient(root, { alias: "any", target: "other/tool" }, away)).toBe(false);
  expect(policy(root, { alias: "any", target: "away/tool" }, away)).toBe(false);
  const task = { kind: "task", revision: step.revision, contract: away.contract } as const;
  expect(lenient(root, { alias: "any", target: "away/tool" }, task)).toBe(false);
  expect(lenient(root, { alias: "any", target: "kv/get" }, read)).toBe(false);
  expect(lenient(root, { alias: "any", target: "kv/get", with: { namespace: "a" } }, read)).toBe(true);
  const write = { kind: "host", contract: toolOf("kv/set").contract } as const;
  expect(lenient(root, { alias: "any", target: "kv/set", with: { namespace: "a" } }, write)).toBe(false);
});
