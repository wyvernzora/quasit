import { expect, test } from "vitest";

import { callPaths, pathCeiling } from "../../../src/task/test-panel/call-paths.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";
import { contracts, rowsOf, task, tasks } from "../../support/task-code.js";

const shape = (name: string) =>
  rowsOf(name).map(({ key, depth, parent, loop, prompt, writes }) => ({ key, depth, parent, loop, prompt, writes }));

test("an ordinary tree is listed whole and not said to be cut", () => {
  expect(callPaths(task("helpdesk/triage"), tasks, contracts, []).cut).toBe(false);
  expect(callPaths(task("helpdesk/escalate"), tasks, contracts, []).cut).toBe(false);
});

test("ten tasks that each may call the others stop at the ceiling, which is said", () => {
  const names = Array.from({ length: 10 }, (_, i) => "mesh/t" + String(i));
  const mesh: TaskEntry[] = names.map(name => ({
    name,
    driver: "typescript",
    description: "",
    path: "tasks/" + name,
    tools: names.filter(other => other !== name).map(target => ({ alias: target.slice(5), target })),
  }));
  const first = mesh[0];
  if (!first) {
    throw new Error("No mesh");
  }
  const listed = callPaths(first, mesh, contracts, []);
  expect(listed.rows).toHaveLength(pathCeiling);
  expect(listed.cut).toBe(true);
  expect(listed.rows.slice(0, 3).map(row => [row.key, row.loop])).toEqual([
    ["mesh/t1", false],
    ["mesh/t1 › mesh/t0", true],
    ["mesh/t1 › mesh/t2", false],
  ]);
});

test("each target a task may call is a row, a task's own targets nested under it, once per manifest", () => {
  expect(shape("helpdesk/triage")).toEqual([
    { key: "helpdesk/classify", depth: 0, parent: undefined, loop: false, prompt: true, writes: false },
    { key: "helpdesk/route", depth: 0, parent: undefined, loop: false, prompt: false, writes: false },
    {
      key: "helpdesk/route › helpdesk/classify",
      depth: 1,
      parent: "helpdesk/route",
      loop: false,
      prompt: true,
      writes: false,
    },
    { key: "kv/get", depth: 0, parent: undefined, loop: false, prompt: false, writes: false },
    { key: "kv/set", depth: 0, parent: undefined, loop: false, prompt: false, writes: true },
    { key: "crm/update_contact", depth: 0, parent: undefined, loop: false, prompt: false, writes: true },
  ]);
});

test("a task already above itself on its path is drawn once more and not followed", () => {
  expect(shape("helpdesk/escalate").map(({ key, loop }) => [key, loop])).toEqual([
    ["helpdesk/route", false],
    ["helpdesk/route › helpdesk/classify", false],
    ["loops/ping", false],
    ["loops/ping › loops/pong", false],
    ["loops/ping › loops/pong › loops/ping", true],
  ]);
  // The root counts as above its own calls.
  expect(shape("loops/ping").map(({ key, loop }) => [key, loop])).toEqual([
    ["loops/pong", false],
    ["loops/pong › loops/ping", true],
  ]);
});

test("until the contracts are read, and for a tool they do not mark read-only, a tool counts as a write", () => {
  const { rows } = callPaths(task("helpdesk/triage"), tasks, undefined, []);
  expect(rows.filter(row => row.writes).map(row => row.key)).toEqual(["kv/get", "kv/set", "crm/update_contact"]);
  expect(rows.find(row => row.key === "helpdesk/route")?.node.sub).toBe("Task");
});

test("a tool the contracts, once read, do not list counts as a write", () => {
  const unlisted: TaskEntry = {
    name: "odd/unlisted",
    driver: "typescript",
    description: "",
    path: "tasks/odd/unlisted",
    tools: [{ alias: "gone", target: "crm/gone" }],
  };
  const [row] = callPaths(unlisted, [unlisted], contracts, []).rows;
  expect(row).toMatchObject({ key: "crm/gone", writes: true });
});
