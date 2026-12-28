import { expect, test } from "vitest";

import { addAnswer, answerOf } from "../../src/editor/answers.js";
import type { Call } from "../../src/trace/call-tree.js";

const call = (extra: Partial<Call> = {}): Call => ({
  id: "c",
  name: "tickets/get",
  driver: "host",
  task: false,
  status: "succeeded",
  input: { value: { id: "T-1" } },
  output: { value: { open: true } },
  startedAt: 0,
  messages: [],
  retries: [],
  children: [],
  ...extra,
});

test("a host, connection or inference call answers with its input and output", () => {
  expect(answerOf(call())).toEqual({ input: { id: "T-1" }, output: { open: true } });
  expect(answerOf(call({ driver: "mcp" }))).toEqual({ input: { id: "T-1" }, output: { open: true } });
  expect(answerOf(call({ driver: "inference", task: true }))).toEqual({ input: { id: "T-1" }, output: { open: true } });
});

test("a TypeScript task, an unfinished or failed call and a value not recorded whole give no answer", () => {
  expect(answerOf(call({ driver: "typescript", task: true }))).toBeUndefined();
  expect(answerOf(call({ status: "failed" }))).toBeUndefined();
  expect(answerOf(call({ status: "running" }))).toBeUndefined();
  expect(answerOf(call({ output: { redacted: true } }))).toBeUndefined();
  expect(answerOf(call({ output: { value: { open: null }, redactedPaths: [["open"]] } }))).toBeUndefined();
  expect(answerOf(call({ input: { value: [1] } }))).toBeUndefined();
});

test("an answer is added under its target once, beside the answers already there", () => {
  const answer = { input: { id: "T-1" }, output: { open: true } };
  const added = addAnswer("", "tickets/get", answer);
  expect(JSON.parse(added)).toEqual({ "tickets/get": [answer] });
  expect(addAnswer(added, "tickets/get", answer)).toBe(added);
  const other = { input: { id: "T-2" }, output: { open: false } };
  const both = addAnswer(addAnswer('{ "kv/get": [{ "output": {} }] }', "tickets/get", answer), "tickets/get", other);
  expect(JSON.parse(both)).toEqual({ "kv/get": [{ output: {} }], "tickets/get": [answer, other] });
  expect(() => addAnswer("[]", "tickets/get", answer)).toThrow("not a JSON object");
});
