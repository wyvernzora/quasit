import { expect, it } from "vitest";

import { isWaitOf, waitIdOf } from "../../../src/durable/waits/question.js";
import type { RunWait } from "../../../src/store/waits/store.js";

const call = { runId: "run-1", path: "0/2", operation: { position: 5, name: "5:4:0/2:call:digest" } };
/** Worked out with `sha256sum`, since waits are stored under it. */
const id = "CFF9qnWQOYdXUYwT0NEdhEhQ3_-uhN0YpZUIP4MjCbY";
const row: RunWait = {
  ...{ id, runId: "run-1", path: "0/2", position: 5, kind: "approval", beganAt: 1, dueAt: 2 },
  ...{ outcome: null, endedAt: null, runEnd: null, actor: null, answer: null, resumedAt: null },
};

it("names a question by its run, its position and the name of its step", () => {
  expect(waitIdOf(call)).toBe(id);
  expect(isWaitOf(row, call)).toBe(true);
});

it.each([
  ["of another run", {}, { runId: "run-2" }],
  ["of the same question in another run", { runId: "run-2" }, { runId: "run-2" }],
  ["of another step", {}, { operation: { ...call.operation, position: 6 } }],
  ["that was pointed to another step", { position: 6 }, { operation: { ...call.operation, position: 6 } }],
  ["of another question at its place", {}, { operation: { ...call.operation, name: "5:4:0/2:call:other" } }],
  ["that was given to another run", { runId: "run-2" }, {}],
  ["whose position was changed", { position: 6 }, {}],
  ["of another call", { path: "0/3" }, {}],
])("a row %s is not that of the call", (_, other, asked) => {
  expect(isWaitOf({ ...row, ...other }, { ...call, ...asked })).toBe(false);
});
