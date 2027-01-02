import { expect, test } from "vitest";

import {
  type ChangeEvidence,
  decodeChangeEvidence,
  encodeChangeEvidence,
} from "../../../../src/saved/activate/decide/evidence.js";
import { evidenceCodec } from "../../../../src/saved/check/run/stored-evidence.js";
import { sealed } from "../../../../src/saved/check/run/evidence.js";
import { digestOfSubject } from "../../../../src/saved/check/run/subject.js";
import { contextIdOf } from "../../../../src/saved/check/context.js";
import { id } from "../../../support/saved/saving.js";
import { plainContext } from "../../../support/saved/stored-checks.js";
import { subjectParts } from "../../../support/saved/subjects.js";

const assumed = {
  taskId: id("a"),
  alias: "send",
  connection: id("c1"),
  tool: "send",
  contract: "0".repeat(64) as never,
};
const evidence: ChangeEvidence = {
  ...{ rule: "configuration", ruleVersion: 1, validationId: "v1", predecessorId: "a1", snapshotId: "s1" },
  settings: { id: "e1", digest: "d1" },
  reductions: [{ kind: "server_narrowed" }, { kind: "secret_renewed", id: "token" }],
  expansions: [{ kind: "workflow", id: "w1" }],
  blocked: ["w2", null],
  check: {
    ...{ taskIds: ["a"], assumed: [{ ...assumed, basis: "same destination" }], checkersVersion: 1 },
    context: plainContext,
  },
  ...{ decidedAt: 1, expiresAt: 2 },
};
const text =
  '{"operation":2,"evidence":{"rule":"configuration","ruleVersion":1,"validationId":"v1","predecessorId":"a1",' +
  '"snapshotId":"s1","settings":{"id":"e1","digest":"d1"},"reductions":[{"kind":"server_narrowed"},' +
  '{"kind":"secret_renewed","id":"token"}],"expansions":[{"kind":"workflow","id":"w1"}],"blocked":["w2",null],' +
  '"check":{"taskIds":["a"],"assumed":[{"taskId":"a",' +
  `"alias":"send","connection":"c1","tool":"send","contract":"${"0".repeat(64)}","basis":"same destination"}],` +
  '"checkersVersion":1,"context":{"settings":{"id":"settings","digest":"0"},"generations":{"policy":"p1",' +
  '"permissions":"r1","credentials":"c1","builtins":"b1"},"builtins":[],"connections":[]}},"decidedAt":1,"expiresAt":2}}';

// A change of the form leaves evidence that nobody can read, unless the old form is read still.
test("the evidence of a change is written as it always was, and read back as it was", () => {
  expect(Buffer.from(encodeChangeEvidence(evidence)).toString()).toBe(text);
  expect(decodeChangeEvidence(Buffer.from(text))).toEqual(evidence);
});

test("no evidence of a change passes for that of a check, nor one of a check for that of a change", () => {
  const subject = { ...subjectParts({ kind: "review" }), contextId: contextIdOf(plainContext, 1) };
  const checked = evidenceCodec.encode(
    sealed({
      ...{ subject, subjectDigest: digestOfSubject(subject), checkersVersion: 1, context: plainContext },
      ...{ outstanding: [], checkedAt: 1, expiresAt: 2 },
    }),
  );
  const other = { code: "internal" };
  expect(() => decodeChangeEvidence(checked)).toThrow(expect.objectContaining(other));
  expect(() => evidenceCodec.decode(Buffer.from(text))).toThrow(expect.objectContaining(other));
});

test("nothing is written that the form has no place for, nor an interface that an author only expects", () => {
  const { check } = evidence;
  for (const given of [
    { ...evidence, actor: "someone" },
    { ...evidence, rule: "full" },
    { ...evidence, check: { ...check, assumed: [{ ...assumed, basis: "pinned" }] } },
  ]) {
    expect(() => encodeChangeEvidence(given as ChangeEvidence)).toThrow("has another form");
  }
});
