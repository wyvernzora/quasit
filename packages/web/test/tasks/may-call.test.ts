import { expect, test } from "vitest";

import type { Tool } from "@quasit/api";

import { type ContractsAnswer, mayCall } from "../../src/tasks/may-call.js";
import type { TaskEntry } from "../../src/tasks/entries.js";

const entry = (name: string, driver: string, targets: readonly string[] = []): TaskEntry => ({
  name,
  driver,
  description: "",
  path: "tasks/" + name,
  tools: targets.map((target, index) => ({ alias: "a" + String(index), target })),
});

const tool = (name: string, kind: Tool["kind"], readOnly?: true): Tool => ({
  name,
  kind,
  driver: "mcp",
  description: "",
  input: {},
  output: {},
  ...(readOnly && { readOnly }),
});

const contracts: ContractsAnswer = {
  tools: [
    tool("helpdesk/classify", "task"),
    tool("helpdesk/route", "task"),
    tool("kv/get", "host", true),
    tool("kv/set", "host"),
    tool("zendesk/search", "connection", true),
    tool("zendesk/update", "connection"),
    tool("survey/list", "connection", true),
  ],
  unreachable: ["crm"],
  unusable: ["zendesk/merge"],
};

const tasks = [entry("helpdesk/classify", "inference"), entry("helpdesk/route", "typescript")];

const nodes = (targets: readonly string[], problems = [] as { path: string; code: string; message: string }[]) =>
  mayCall(entry("helpdesk/triage", "typescript", targets), tasks, contracts, problems).map(({ title, sub }) => [
    title,
    sub,
  ]);

test("a task reads as a prompt task or a task by its driver, by its short name", () => {
  const [prompt, plain] = mayCall(
    entry("t", "typescript", ["helpdesk/classify", "helpdesk/route"]),
    tasks,
    contracts,
    [],
  );
  expect(prompt).toEqual({
    target: "helpdesk/classify",
    title: "classify",
    sub: "Prompt task",
    icon: "task",
    task: "helpdesk/classify",
  });
  expect(plain).toMatchObject({ title: "route", sub: "Task", task: "helpdesk/route" });
});

test("a task that does not load reads so, without a kind, and still leads to its page", () => {
  const broken: TaskEntry = {
    name: "helpdesk/classify",
    description: "Invalid YAML",
    path: "tasks/helpdesk/classify",
    tools: [],
  };
  expect(mayCall(entry("t", "typescript", ["helpdesk/classify"]), [broken], contracts, [])).toEqual([
    {
      target: "helpdesk/classify",
      title: "classify",
      sub: "Does not load",
      icon: "task",
      task: "helpdesk/classify",
      unloaded: true,
    },
  ]);
});

test("a tool reads unless it declared itself read-only, built in or of its connection", () => {
  expect(nodes(["kv/get", "kv/set", "zendesk/search", "zendesk/update"])).toEqual([
    ["kv/get", "Reads, built in"],
    ["kv/set", "Writes, built in"],
    ["zendesk/search", "Reads, zendesk"],
    ["zendesk/update", "Writes, zendesk"],
  ]);
  const [read, write] = mayCall(entry("t", "typescript", ["kv/get", "zendesk/update"]), tasks, contracts, []);
  expect(read).toEqual({ target: "kv/get", title: "kv/get", sub: "Reads, built in", icon: "cube", builtIn: true });
  expect(write).toEqual({
    target: "zendesk/update",
    title: "zendesk/update",
    sub: "Writes, zendesk",
    icon: "conn",
    writes: true,
  });
});

test("a tool of an unreachable connection, or of one with a problem, is broken", () => {
  const problem = { path: "/settings/connections/survey/auth/secret", code: "secret_missing", message: "m" };
  const elsewhere = { path: "/settings/connections/surveys/auth/secret", code: "secret_missing", message: "m" };
  expect(nodes(["crm/find", "survey/list"], [problem])).toEqual([
    ["crm/find", "Writes, crm, broken"],
    ["survey/list", "Reads, survey, broken"],
  ]);
  expect(nodes(["survey/list"], [elsewhere])).toEqual([["survey/list", "Reads, survey"]]);
  const [broken] = mayCall(entry("t", "typescript", ["crm/find"]), tasks, contracts, []);
  expect(broken).toMatchObject({ icon: "conn", writes: true, broken: true });
});

test("a target that is no task and no tool of a connection that answered does not exist", () => {
  expect(nodes(["helpdesk/gone", "zendesk/delete"])).toEqual([
    ["helpdesk/gone", "Does not exist"],
    ["zendesk/delete", "Does not exist"],
  ]);
});

test("a tool whose contract cannot be compiled cannot be used, and one a broken connection did not list is broken", () => {
  const problem = { path: "/settings/connections/billing/auth/secret", code: "secret_missing", message: "m" };
  expect(nodes(["zendesk/merge", "billing/charge", "billing2/charge"], [problem])).toEqual([
    ["zendesk/merge", "Cannot be used, zendesk"],
    ["billing/charge", "Broken, billing"],
    ["billing2/charge", "Does not exist"],
  ]);
  const [unusable] = mayCall(entry("t", "typescript", ["zendesk/merge"]), tasks, contracts, []);
  expect(unusable).toEqual({
    target: "zendesk/merge",
    title: "zendesk/merge",
    sub: "Cannot be used, zendesk",
    icon: "conn",
    broken: true,
  });
});

test("two aliases of one target are one node, in the manifest's order", () => {
  expect(nodes(["kv/get", "helpdesk/route", "kv/get"])).toEqual([
    ["kv/get", "Reads, built in"],
    ["route", "Task"],
  ]);
});

test("until the contracts are read a tool's line is empty, while a task's is known", () => {
  expect(mayCall(entry("t", "typescript", ["kv/get", "helpdesk/route"]), tasks, undefined, []).map(n => n.sub)).toEqual(
    ["", "Task"],
  );
});
