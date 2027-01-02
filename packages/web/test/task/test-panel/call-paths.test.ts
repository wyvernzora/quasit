import { expect, test } from "vitest";

import { callPaths, pathCeiling } from "../../../src/task/test-panel/call-paths.js";
import { entry, idOf, knownOf, rowsOf } from "../../support/task-code.js";

test("each target a task may call is a row once, with a task's own targets under it", () => {
  const rows = rowsOf("helpdesk/triage");
  const pathAt = new Map(rows.map(({ key, path }) => [key, path]));
  const shape = rows.map(({ path, id, depth, parent = "", writes }) => [path, id, depth, pathAt.get(parent), writes]);
  expect(shape).toEqual([
    ["helpdesk/classify", idOf("helpdesk/classify"), 0, undefined, false],
    ["helpdesk/route", idOf("helpdesk/route"), 0, undefined, false],
    ["helpdesk/route › helpdesk/classify", idOf("helpdesk/classify"), 1, "helpdesk/route", false],
    ["kv/get", idOf("kv/get"), 0, undefined, false],
    ["kv/set", idOf("kv/set"), 0, undefined, true],
    ["crm/update_contact", idOf("crm/update_contact"), 0, undefined, true],
    ["crm/find_contact", idOf("crm/find_contact"), 0, undefined, false],
  ]);
});

test("a task already above itself on its path is drawn once more and not followed", () => {
  // The root counts as above its own calls.
  expect(rowsOf("loops/ping").map(({ path, loop }) => [path, loop])).toEqual([
    ["loops/pong", false],
    ["loops/pong › loops/ping", true],
  ]);
});

test("ten tasks that each may call the others stop at the ceiling, which is said", () => {
  const names = Array.from({ length: 10 }, (_, index) => "mesh/t" + String(index));
  const mesh = names.map(name =>
    entry(
      name,
      "typescript",
      names.filter(other => other !== name),
    ),
  );
  const listed = callPaths(mesh[0] ?? expect.fail(), knownOf(mesh));
  expect([listed.rows.length, listed.cut]).toEqual([pathCeiling, true]);
});

test("a tool counts as one that writes where the tools are not read, or its connection does not tell of it", () => {
  const task = entry("odd", "typescript", ["kv/get", "crm/gone"]);
  const writing = (given: Parameters<typeof knownOf>[1]) =>
    callPaths(task, knownOf([task], given)).rows.map(({ writes }) => writes);
  expect(writing({ tools: undefined })).toEqual([true, true]);
  expect(writing({})).toEqual([false, true]);
});
