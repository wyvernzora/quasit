import { expect, test } from "vitest";

import type { Tool } from "@quasit/api";

import { connectionProblem, connectionState, secretState, toolsText } from "../src/connections/state.js";
import { connectionRows } from "../src/connections/rows.js";
import {
  boundBy,
  connectionKind,
  connectionNamed,
  connectionsOf,
  connectionTools,
  otherUsers,
  toolUsers,
} from "../src/connections/entries.js";
import type { ContractsAnswer } from "../src/tasks/may-call.js";
import type { Settings, SettingsAnswer } from "../src/settings/document.js";
import type { TaskEntry } from "../src/tasks/entries.js";

import { settingsOf } from "./support/settings.js";

const tool = (name: string, kind: Tool["kind"] = "connection"): Tool => ({
  name,
  kind,
  driver: "http",
  description: "",
  input: {},
  output: {},
});
const contracts = (tools: Tool[], unreachable: string[] = []): ContractsAnswer => ({
  tools,
  unreachable,
  unusable: [],
});
const task = (name: string, targets: string[]): TaskEntry => ({
  name,
  driver: "inference",
  description: "",
  path: name,
  tools: targets.map(target => ({ alias: target, target })),
});
const settings = (connections: Settings["connections"]) => settingsOf({ connections });
const problem = (path: string, code: string) => ({ path, code, message: "Message of " + code });

test("a connection is broken by each problem the server lists under its entry, with that problem's reason", () => {
  const reasons = [
    "secret_missing",
    "secret_unreadable",
    "secrets_off",
    "taken_by_mount",
    "taken_by_task",
    "other",
  ].map(code => connectionState("c", [problem("/settings/connections/c/auth/secret", code)], contracts([]), false));
  expect(reasons.map(state => (state.state === "broken" ? state.reason : state.state))).toEqual([
    "Secret is not set",
    "Secret cannot be read",
    "Secret store is off",
    "Name taken by a mount",
    "Name taken by a task",
    "Message of other",
  ]);
  expect(connectionState("c", [problem("/settings/connections/c", "taken_by_task")], undefined, true).state).toBe(
    "broken",
  );
});

test("a problem under a connection whose name only starts with another's is not the other's", () => {
  const problems = [problem("/settings/connections/c-api/url", "secret_missing")];
  expect(connectionProblem(problems, "c")).toBeUndefined();
  expect(connectionState("c", problems, contracts([]), false)).toEqual({ state: "working" });
});

test("a connection the listing did not reach is not answering; one read while the listing is in flight is checking", () => {
  expect(connectionState("c", [], contracts([], ["c"]), false)).toEqual({ state: "broken", reason: "Not answering" });
  expect(connectionState("c", [], contracts([], ["c"]), true)).toEqual({ state: "checking" });
  expect(connectionState("c", [], undefined, false)).toEqual({ state: "unknown" });
  expect(connectionState("c", [], contracts([], ["c-api"]), false)).toEqual({ state: "working" });
});

test("the Tools cell counts the connection's own tools, an ellipsis while checking and a dash when broken", () => {
  const listed = contracts([tool("c/a"), tool("c/b"), tool("c-api/request"), tool("c/x", "task"), tool("d/c")]);
  expect(toolsText({ state: "working" }, listed, "c")).toBe("2");
  expect(connectionTools(listed, "c").map(each => each.name)).toEqual(["c/a", "c/b"]);
  expect(toolsText({ state: "checking" }, listed, "c")).toBe("…");
  expect(toolsText({ state: "broken", reason: "Not answering" }, listed, "c")).toBe("—");
  expect(toolsText({ state: "working" }, undefined, "c")).toBe("—");
});

test("Bound by names the tasks binding a tool of the connection, not one whose name it only starts", () => {
  const tasks = [
    task("support/triage", ["tickets/search", "other/x"]),
    task("reports/weekly", ["tickets-api/request"]),
    task("support/digest", ["support/triage"]),
  ];
  expect(boundBy(tasks, "tickets")).toEqual(["triage"]);
  expect(boundBy(tasks, "tickets-api")).toEqual(["weekly"]);
  expect(boundBy(tasks, "nothing")).toEqual([]);
  expect(toolUsers(tasks, "tickets/search")).toEqual(["triage"]);
  expect(toolUsers(tasks, "tickets/search-all")).toEqual([]);
});

test("a connection's kind is MCP or HTTP, or its driver's own name", () => {
  expect([connectionKind("mcp"), connectionKind("http"), connectionKind("grpc")]).toEqual(["MCP", "HTTP", "grpc"]);
  expect(connectionKind("constructor")).toBe("constructor");
});

test("names such as __proto__ and constructor are connections, secrets and namespaces like any other", () => {
  const doc = settings(
    JSON.parse(
      '{"__proto__":{"driver":"mcp","url":"u","auth":{"header":"h","secret":"constructor"}},"constructor":{"driver":"http","baseUrl":"b"}}',
    ) as Settings["connections"],
  );
  expect(connectionsOf(doc).map(([name]) => name)).toEqual(["__proto__", "constructor"]);
  expect(connectionNamed(doc, "constructor")).toEqual({ driver: "http", baseUrl: "b" });
  expect(connectionNamed(doc, "toString")).toBeUndefined();
  expect(otherUsers(doc, "constructor", "constructor")).toEqual(["__proto__"]);
  expect(secretState({ enabled: true, secrets: [{ name: "constructor", updatedAt: 5 }] }, "__proto__")).toEqual({
    state: "missing",
  });
  expect(
    secretState({ enabled: true, secrets: [{ name: "__proto__", updatedAt: 5, unreadable: true }] }, "__proto__"),
  ).toEqual({ state: "unreadable" });
  expect(boundBy([task("t", ["__proto__/x"])], "__proto__")).toEqual(["t"]);
  expect(connectionsOf(undefined)).toEqual([]);
});

test("the rows follow the document's order, each with its state, tools and binding tasks once those are read", () => {
  const answer: SettingsAnswer = {
    version: 1,
    settings: settings({ b: { driver: "mcp", url: "u" }, a: { driver: "http", baseUrl: "v" } }),
    problems: [problem("/settings/connections/a/auth/secret", "secret_missing")],
  };
  const rows = connectionRows(answer, { contracts: contracts([tool("b/x")]), checking: false, tasks: undefined });
  expect(rows.map(row => [row.name, row.state.state, row.tools, row.bound])).toEqual([
    ["b", "working", "1", undefined],
    ["a", "broken", "—", undefined],
  ]);
  const bound = connectionRows(answer, { contracts: undefined, checking: true, tasks: [task("s/t", ["b/x"])] });
  expect(bound.map(row => [row.state.state, row.tools, row.bound])).toEqual([
    ["checking", "…", ["t"]],
    ["broken", "—", []],
  ]);
});
