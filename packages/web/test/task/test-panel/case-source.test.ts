import { expect, test } from "vitest";

import { caseSource } from "../../../src/task/test-panel/case-source.js";
import { rowsOf } from "../../support/task-code.js";

const rows = rowsOf("helpdesk/triage");
const answer = { input: { key: "1" }, output: { found: true } };

test("a case gives its input and pins its answers, a target's only one for any input", () => {
  const several = [answer, { input: { key: "2" }, output: { found: false } }];
  const answers = { "kv/get": [answer], "helpdesk/classify": several, "kv/list": [] };
  const { input, recorded, modes } = caseSource({ input: { a: 1 }, live: [], answers }, rows);
  expect(input).toEqual({ a: 1 });
  expect([...recorded]).toEqual([
    ["kv/get", [{ output: { found: true } }]],
    ["helpdesk/classify", several],
  ]);
  // A call the case neither answers nor names keeps the panel's default.
  expect([...modes]).toEqual([
    ["kv/get", "pinned"],
    ["helpdesk/classify", "pinned"],
  ]);
});

test("a case makes the tools it names live, by name or by prefix, but not one it answers nor a task", () => {
  const modesOf = (live: string[]) =>
    Object.fromEntries(caseSource({ input: {}, live, answers: { "kv/get": [answer] } }, rows).modes);
  expect(modesOf(["kv/*"])).toEqual({ "kv/set": "live", "kv/get": "pinned" });
  expect(modesOf(["crm/update_contact", "helpdesk/*", "k/*", "kv"])).toEqual({
    "crm/update_contact": "live",
    "kv/get": "pinned",
  });
});
