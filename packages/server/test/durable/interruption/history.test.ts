import { randomUUID } from "node:crypto";

import { DBOSJSON, serializeResError } from "@dbos-inc/dbos-sdk/internal/serialization";
import { expect } from "vitest";

import { digestOf } from "../../../dist/durable/private/operations.js";
import { SafeFailure } from "../../../dist/durable/safe-failure.js";
import { asAdmin } from "../../support/store/admin.ts";
import { durableTest } from "../../support/durable/test.ts";

import { type History, nothing, takenUp } from "./attempted.ts";

/** A root that called three things, of which the last was refused for its time. */
const sparse: History = ({ task, enter, call, close, refusedTask }) => ({
  ...{ 1: task("0"), 2: enter("0"), 3: call("0/0"), 5: call("0/1") },
  ...{ 7: task("0/2"), 8: close("0/2", "timeout"), 9: refusedTask("0/3"), 10: close("0/3", "timeout") },
  ...{ 11: task("0/4"), 12: close("0/4", "cancelled") },
});

durableTest.for<[string, History]>([
  ["is still open", sparse],
  ["has an end all the same", steps => ({ ...sparse(steps), 13: steps.close("0", {}) })],
])("the first call without an answer is why a run is interrupted whose root %s", async ([, history], { durable }) => {
  const { end, marks, isUntouched, made } = await takenUp(durable, history);
  expect(marks).toEqual([{ reason: "unanswered_call", position: 3, path: "0/0", count: 2 }]);
  expect({ end, isUntouched, made }).toEqual({ end: "run_interrupted", isUntouched: true, made: nothing });
});

const found = (reason: string, position: number, path: string, count = 1) => ({ reason, position, path, count });

durableTest.for<[string, History, object]>([
  [
    "a task refused for time",
    ({ task, enter, refusedTask }) => ({ 1: task("0"), 2: enter("0"), 3: refusedTask("0/0") }),
    found("time_refusal", 3, "0/0"),
  ],
  [
    "two calls refused for time and a timeout before them",
    ({ task, enter, refusedTask, refusedCall, close, refusedResult }) => ({
      ...{ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: close("0/0", "timeout") },
      ...{ 5: refusedCall("0/1"), 6: refusedResult("0/1"), 7: refusedTask("0/2") },
    }),
    found("time_refusal", 5, "0/1", 2),
  ],
  [
    "a call refused for time without its result",
    ({ task, enter, refusedCall }) => ({ 1: task("0"), 2: enter("0"), 3: refusedCall("0/0") }),
    found("unanswered_call", 3, "0/0"),
  ],
  [
    "a call that ran out of time",
    ({ task, enter, call, result }) => ({ 1: task("0"), 2: enter("0"), 3: call("0/0"), 4: result("0/0", "timeout") }),
    found("timeout", 4, "0/0"),
  ],
  [
    "a child whose timeout was caught before more work",
    ({ task, enter, call, close, result }) => ({
      ...{ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: enter("0/0"), 5: close("0/0", "timeout") },
      ...{ 6: call("0/1"), 7: result("0/1", "cancelled"), 8: call("0/2"), 9: result("0/2", {}) },
    }),
    found("timeout", 5, "0/0"),
  ],
  [
    "a child that was cancelled before its turn",
    ({ task, enter, close }) => ({ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: close("0/0", "cancelled") }),
    found("cancellation", 4, "0/0"),
  ],
  ["nothing but its discovery", () => ({}), found("ambiguous_stop", 0, "0")],
  [
    "a call that failed on its own and an open child",
    ({ task, enter, call, result }) => ({
      ...{ 1: task("0"), 2: enter("0"), 3: call("0/0"), 4: result("0/0", "provider"), 5: task("0/1") },
    }),
    found("ambiguous_stop", 1, "0", 2),
  ],
])("a run that saved %s is interrupted for it", async ([, history, mark], { durable }) => {
  const { end, marks, isUntouched, made, log } = await takenUp(durable, history);
  expect(marks).toEqual([mark]);
  expect({ end, isUntouched, made }).toEqual({ end: "run_interrupted", isUntouched: true, made: nothing });
  const { path, ...where } = mark as ReturnType<typeof found>;
  expect(path).toMatch(/^0/);
  expect(log).toContain(JSON.stringify(where).slice(1, -1));
});

durableTest.for<[string, History, string]>([
  ["the root's open", ({ task, enter }) => ({ 2: enter("0"), 3: task("0/0") }), "2: task-enter of 0"],
  ["the root's entry", ({ task }) => ({ 1: task("0"), 3: task("0/0") }), "3: task-open of 0/0"],
  [
    "the root's entry and a call's result",
    ({ task, call, close }) => ({ 1: task("0"), 3: call("0/0"), 5: close("0", {}) }),
    "3: leaf-open of 0/0",
  ],
])("a run that saved steps without %s before them is refused, not marked", async ([, history, where], { durable }) => {
  const { end, marks, isUntouched, made, log } = await takenUp(durable, history);
  expect({ end, marks, isUntouched, made }).toEqual({ end: "internal", marks: [], isUntouched: true, made: nothing });
  expect(log).toContain(`The saved steps are not those of one run at position ${where}`);
});

durableTest("a run is refused whose saved result has the receipt of another call", async ({ durable }) => {
  const operation = { at: 1, order: 0, input: digestOf({}), outcome: { status: "failed", error: "tool" } };
  const history: History = ({ task, enter, call, result, close }) => {
    const ended = result("0/0", "provider");
    const receipted = { ...ended, body: { ...ended.body, operation } };
    return { 1: task("0"), 2: enter("0"), 3: call("0/0"), 4: receipted, 5: close("0", {}) };
  };
  const refused = { end: "record_invalid", marks: [], isUntouched: true, made: nothing };
  expect(await takenUp(durable, history)).toMatchObject(refused);
});

/** The only claim of a run whose root has ended, with what is told of its one win. */
const claimOf =
  (told: { expiresAt?: number; order?: number }): History =>
  ({ task, enter, call, result, close }) => {
    const { at } = result("0/0", {}).body as { at: number };
    const input = { entries: [{ key: "work" }], ttlSeconds: 60 };
    const output = { claimed: ["work"] };
    const win = { key: "work", id: randomUUID(), position: 0, expiresAt: told.expiresAt ?? at + 60_000 };
    const outcome = { status: "succeeded", digest: digestOf(output) };
    const operation = { at, order: told.order ?? 0, input: digestOf(input), outcome, acquired: [win] };
    const open = call("0/0");
    const ended = result("0/0", output);
    return {
      ...{ 1: task("0"), 2: enter("0"), 5: close("0", {}) },
      3: { ...open, body: { ...open.body, name: "lease/claim", mode: "live", input } },
      4: { ...ended, body: { ...ended.body, operation } },
    };
  };

durableTest.for([
  ["an expiry that its claim does not give", { expiresAt: 1 }, "record_invalid"],
  ["an order after another that is not there", { order: 1 }, "internal"],
  ["what its claim did", {}, "succeeded"],
] as const)("a run whose root has ended and a receipt with %s ends as %s", async ([, told, end], { durable }) => {
  expect(await takenUp(durable, claimOf(told))).toMatchObject({ end, marks: [], isUntouched: true, made: nothing });
});

const one: History = ({ task, enter }) => ({ 1: task("0"), 2: enter("0") });

/** Change the last saved step of the run. */
const changing = (database: string, change: string, value?: string) => (id: string) =>
  asAdmin(
    `UPDATE dbos.operation_outputs SET ${change} WHERE workflow_uuid = $1 AND function_id = 2`,
    database,
    value === undefined ? [id] : [id, value],
  );

durableTest.for([
  { what: "neither answered nor failed", change: "output = NULL", end: "record_unreadable" },
  { what: "both answered and failed", change: "error = output", end: "record_unreadable" },
  {
    what: "answered no text",
    change: `output = '{"json":7,"__dbos_serializer":"superjson"}'`,
    end: "record_unreadable",
  },
  { what: "is in no known format", change: "serialization = 'another'", end: "record_unreadable" },
  { what: "is of another application", change: "application_name = 'another'", end: "record_unreadable" },
  { what: "is a child run", change: "child_workflow_id = 'another'", end: "record_unreadable" },
])("a run with a saved step that $what ends as $end, without a mark", async ({ change, end }, { durable }) => {
  const run = await takenUp(durable, one, { change: changing(durable.database, change) });
  expect(run).toMatchObject({ end, marks: [], isUntouched: true, made: nothing });
  expect(run.log).toContain('"level":"error","msg":"run not evaluated"');
});

durableTest.for([
  { code: "record_too_large", end: "record_too_large" },
  { code: "timeout", end: "internal" },
] as const)(
  "a run with a step that failed as $code ends as $end, without a mark",
  async ({ code, end }, { durable }) => {
    // As the library stores what a step threw.
    const { serializedValue } = await serializeResError(new SafeFailure(code), DBOSJSON, undefined);
    const change = changing(durable.database, "output = NULL, error = $2", String(serializedValue));
    const run = await takenUp(durable, one, { change });
    expect(run).toMatchObject({ end, marks: [], isUntouched: true, made: nothing });
    expect(run.log).toContain('"level":"error","msg":"run not evaluated"');
  },
);
