import { expect, it } from "vitest";

import { limitsFor } from "@quasit/core";

import { openSavedRun, sealSavedRun } from "../../../src/durable/frames/saved-run/argument.js";
import type { SavedRunBody } from "../../../src/durable/frames/saved-run/body.js";
import { frameVersion } from "../../../src/durable/frames/seal.js";
import { sealRecord } from "../../../src/durable/sealed-record.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { refusal } from "../../support/durable/refused.js";
import { liveBody, testBody } from "../../support/saved/made-up-selectors.js";

/** That of every stored run, also once the version of the other frames is another. */
const stored = 1;

const sealAs = (body: unknown, kind = "run", version = stored) => {
  const place = { lineage: "r1", path: "0", kind, version };
  return sealRecord(JSON.stringify({ kind, version, path: "0", body }), place, { keys: fakeRing, maxBytes: 100_000 });
};

const held = (kind: string, subjectId: string, generation = "1") => ({ kind, subjectId, generation });
const selecting = ({ selectors }: SavedRunBody, changed: object) => ({ selectors: { ...selectors, ...changed } });
const [root] = liveBody.selectors.tasks;
const claim = { key: "k", id: "c1", expiresAt: 1.5 };
const target = { kind: "connection", id: "c1", tool: "send" };
const mock = { target, kind: "mock", output: { sent: true } };
const recorded = { target, kind: "recorded", input: { a: 0, b: 1 }, output: {} };
const given = (...answers: readonly object[]) => ({
  ...selecting(testBody, { basis: { ...testBody.selectors.basis, case: null } }),
  ...{ input: {}, test: { answers, modelGrants: [] } },
});
const ofPoll = { ...selecting(liveBody, { origin: "trigger" }), workflow: "w1" };

it.each<[string, SavedRunBody, object]>([
  ["the action of a workflow", liveBody, { workflow: "w1", input: { zero: -0, nested: [null, "\0"] } }],
  ["a poll", liveBody, { ...ofPoll, start: { kind: "poll", claims: [claim, { ...claim, key: "l" }] } }],
  [
    "a test with answers that differ",
    testBody,
    given(
      ...[mock, recorded, { ...recorded, input: { a: -0, b: 1 } }, { ...recorded, input: { b: 1, a: 0 } }],
      ...[mock, recorded].map(one => ({ ...one, target: { ...target, tool: "list" } })),
    ),
  ],
  ["the longest ID", liveBody, { workflow: "𝒳".repeat(200) }],
])("the argument of %s opens as it was sealed", async (_, body, changed) => {
  const whole = { ...body, ...changed };
  expect(await openSavedRun("r1", await sealSavedRun("r1", whole, fakeRing), fakeRing)).toEqual(whole);
});

it.each<[string, SavedRunBody, object]>([
  ["a member that there is not", liveBody, { prompt: "text" }],
  ["a selector that there is not", liveBody, selecting(liveBody, { later: 1 })],
  ["a member of a task that there is not", liveBody, selecting(liveBody, { tasks: [{ ...root, source: "text" }] })],
  ["another root than its first task", liveBody, selecting(liveBody, { root: "t2" })],
  ["a task twice", liveBody, selecting(liveBody, { tasks: [root, root] })],
  ["an ID that no index holds", liveBody, { workflow: "w".repeat(201) }],
  ["accesses in another order", liveBody, { authorities: [held("grant", '["b",null]'), held("connection", "b")] }],
  ["an access twice", liveBody, { authorities: [held("connection", "b"), held("connection", "b")] }],
  ["a grant in another spelling", liveBody, { authorities: [held("grant", '["b", null]')] }],
  ["a count that there cannot be", liveBody, { authorities: [held("connection", "b", "9223372036854775808")] }],
  ["a start of another origin", liveBody, { start: { kind: "failure" } }],
  ["a schedule of no workflow", liveBody, { ...ofPoll, workflow: null, start: { kind: "schedule", at: 1 } }],
  ["a claim twice", liveBody, { ...ofPoll, start: { kind: "poll", claims: [claim, claim] } }],
  ["no input", liveBody, { input: null }],
  ["the rules of a test for a live run", liveBody, { test: testBody.test }],
  ["a test without rules", testBody, { test: null }],
  ["a saved case with answers of its own", testBody, { test: { answers: [], modelGrants: [] } }],
  ["two fixed answers for one target", testBody, given(mock, recorded, { ...mock, output: {} })],
  [
    "two answers for one input",
    testBody,
    given(recorded, { ...recorded, target: { tool: "send", id: "c1", kind: "connection" }, output: { a: 1 } }),
  ],
  ["a test of a workflow", testBody, { workflow: "w1" }],
])("an argument with %s is neither sealed nor opened", async (_, body, changed) => {
  const wrong = { ...body, ...changed };
  expect((await refusal(sealSavedRun("r1", wrong, fakeRing))).code).toBe("record_invalid");
  expect((await refusal(openSavedRun("r1", await sealAs(wrong), fakeRing))).code).toBe("record_invalid");
});

it("an argument opens only for its run, in its version and with every byte as it was", async () => {
  const sealed = await sealAs(liveBody);
  expect(await openSavedRun("r1", sealed, fakeRing)).toEqual(liveBody);
  const at = sealed.indexOf("ciphertext") + 20;
  const changed = sealed.slice(0, at) + (sealed[at] === "A" ? "B" : "A") + sealed.slice(at + 1);
  const other = await sealAs(liveBody, "run", frameVersion);
  const envelope = await sealAs(liveBody, "envelope");
  const attempts = [
    ["r2", sealed],
    ["r1", changed],
    ["r1", other],
    ["r1", envelope],
  ] as const;
  for (const [id, text] of attempts) {
    expect((await refusal(openSavedRun(id, text, fakeRing))).code).toBe("record_unreadable");
  }
});

it("an input over the most that a run records is not sealed", async () => {
  const input = { text: "x".repeat(67_108_864) };
  const large = { ...liveBody, limits: limitsFor(), input };
  expect((await refusal(sealSavedRun("r1", large, fakeRing))).code).toBe("record_too_large");
});
