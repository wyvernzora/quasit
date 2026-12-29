import type { Tool } from "@quasit/api";

import { callPaths } from "../../src/task/test-panel/call-paths.js";
import type { ContractsAnswer } from "../../src/tasks/may-call.js";
import type { TaskEntry } from "../../src/tasks/entries.js";

// A small helpdesk: triage calls a prompt task, a task that calls the same prompt task, two built-in tools and a
// connection's tool; escalate also calls into a pair of tasks that call each other; odd/outer calls two tasks named
// as members of every object.
const entry = (name: string, driver: string, targets: string[]): TaskEntry => ({
  name,
  driver,
  description: "",
  path: "tasks/" + name,
  tools: targets.map((target, index) => ({ alias: "a" + String(index), target })),
});

export const tasks: TaskEntry[] = [
  entry("helpdesk/classify", "inference", []),
  entry("helpdesk/route", "typescript", ["helpdesk/classify"]),
  entry("helpdesk/triage", "typescript", [
    "helpdesk/classify",
    "helpdesk/route",
    "kv/get",
    "kv/set",
    "crm/update_contact",
    "crm/update_contact",
  ]),
  entry("helpdesk/escalate", "typescript", ["helpdesk/route", "loops/ping"]),
  entry("loops/ping", "typescript", ["loops/pong"]),
  entry("loops/pong", "typescript", ["loops/ping"]),
  // Tasks may be named as members every object inherits.
  entry("odd/outer", "typescript", ["__proto__", "constructor"]),
  entry("__proto__", "typescript", []),
  entry("constructor", "typescript", []),
];

const tool = (name: string, kind: Tool["kind"], readOnly?: true): Tool => ({
  name,
  kind,
  driver: kind === "connection" ? "mcp" : "host",
  description: "",
  input: {},
  output: {},
  ...(readOnly && { readOnly }),
});

export const contracts: ContractsAnswer = {
  tools: [tool("kv/get", "host", true), tool("kv/set", "host"), tool("crm/update_contact", "connection")],
  unreachable: [],
  unusable: [],
};

export function task(name: string) {
  const found = tasks.find(each => each.name === name);
  if (!found) {
    throw new Error("No task " + name);
  }
  return found;
}

/** The rows of a task's granted tree, with the contracts above and no problems. */
export const rowsOf = (name: string) => callPaths(task(name), tasks, contracts, []).rows;

// A chain of tasks: chain/root calls chain/mid, which calls the prompt task chain/leaf.
const chainRoot = entry("chain/root", "typescript", ["chain/mid"]);
const chain = [chainRoot, entry("chain/mid", "typescript", ["chain/leaf"]), entry("chain/leaf", "inference", [])];

/** The rows of chain/root: chain/mid, and chain/leaf under it. */
export const chainRows = callPaths(chainRoot, chain, contracts, []).rows;
