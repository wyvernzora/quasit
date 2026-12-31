import { expect, test } from "vitest";

import { type CheckContext, contextIdOf } from "../../../../src/saved/check/context.js";
import { type EvidenceRow, isEvidenceOf, sealed } from "../../../../src/saved/check/run/evidence.js";
import { evidenceCodec } from "../../../../src/saved/check/run/stored-evidence.js";
import { digestOfSubject } from "../../../../src/saved/check/run/subject.js";
import type { Digest } from "../../../../src/saved/identity/ids.js";
import { evidenceBytes } from "../../../../src/store/saved/validation/evidence.js";
import { id } from "../../../support/saved/saving.js";
import { subjectParts, unasked } from "../../../support/saved/subjects.js";

const rules = { permissions: "1".repeat(64) as Digest, fixtures: "2".repeat(64) as Digest };
const context: CheckContext = {
  settings: { id: "s1", digest: "d1" },
  generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" },
  builtins: [{ id: id("b1"), name: "clock" }],
  connections: [{ id: id("c1"), name: "mail", destination: "https://mail.example.test", contracts: "1" }],
  test: rules,
};
const parts = subjectParts({ kind: "test", root: id("a"), caseId: "case of a" }, { a: ["b"], b: null });
const subject = { ...parts, contextId: contextIdOf(context) };
const evidence = sealed({
  ...{ subject, subjectDigest: digestOfSubject(subject), checkersVersion: 1, context },
  ...{ outstanding: [{ taskId: id("a"), ...unasked }], checkedAt: 1, expiresAt: 2 },
});
const row: EvidenceRow = {
  ...{ id: "attempt", snapshotId: "s1", settingsId: "s1", scope: "test", expiresAt: 2 },
  membershipDigest: subject.membershipDigest,
};

const member = (name: string, calls: string) =>
  `{"id":"${name}","name":"task ${name}","version":"${name}-v1","digest":"${"0".repeat(64)}","driver":"typescript",` +
  `"abi":"typescript-1","product":"${"0".repeat(64)}","calls":${calls}}`;
const ownCase = (name: string) =>
  `{"id":"case of ${name}","taskId":"${name}","name":"one","version":"case-${name}-v1","digest":"${"0".repeat(64)}"}`;
const text =
  `{"form":1,"evidence":{"subject":{"tasks":[${member("a", '["b"]')},${member("b", "null")}],` +
  `"cases":[${ownCase("a")},${ownCase("b")}],"attemptId":"attempt","snapshotId":"s1",` +
  '"contextId":"e4598e2d99dbddac9582dc059db0590b8da11c253c2d30063e4582c4b11fdfc4","scope":{"kind":"test","root":"a","caseId":"case of a"},' +
  `"membershipDigest":"${subject.membershipDigest}"},"subjectDigest":"75d9510a5044be33460f00b13cb8a3f2a7db693e3510c05f5244efb2e06702f6","checkersVersion":1,` +
  '"context":{"settings":{"id":"s1","digest":"d1"},' +
  '"generations":{"policy":"1","permissions":"1","credentials":"1","builtins":"1"},' +
  '"builtins":[{"id":"b1","name":"clock"}],"connections":[{"id":"c1","name":"mail",' +
  '"destination":"https://mail.example.test","contracts":"1"}],' +
  `"test":{"permissions":"${"1".repeat(64)}","fixtures":"${"2".repeat(64)}"}},` +
  `"outstanding":[{"taskId":"a","alias":"send","connection":"c1","tool":"send","contract":"${"0".repeat(64)}",` +
  '"basis":"pinned"}],"checkedAt":1,"expiresAt":2,"checksum":"a45b7ae1eea469d0bf23c2fab4f1346463e1957c14dddafa801b8682a7b42e53"}}';

// A change of the form or of a digest in it leaves evidence that nobody can read, unless the old form is read still.
test("evidence is written as it always was, and read back as it was", () => {
  expect(JSON.parse(Buffer.from(evidenceCodec.encode(evidence)).toString())).toEqual(JSON.parse(text));
  expect(evidenceCodec.decode(Buffer.from(text))).toEqual(evidence);
});

const changedLeaf = (leaf: unknown) => {
  if (typeof leaf === "string") {
    return leaf.replace(/.$/, last => (last === "3" ? "4" : "3"));
  }
  return typeof leaf === "number" ? leaf + 1 : [];
};

/** The value with one of its leaves changed, or with one of its members left out, for each that it has, by its place. */
function* alterations(value: unknown, place = ""): Generator<[string, unknown]> {
  if (typeof value !== "object" || value === null) {
    yield [place, changedLeaf(value)];
    return;
  }
  const like = (members: [string, unknown][]) =>
    Array.isArray(value) ? members.map(([, one]) => one) : Object.fromEntries(members);
  const members = Object.entries(value);
  for (const [key, one] of members) {
    yield [`without ${place}.${key}`, like(members.filter(([other]) => other !== key))];
    for (const [at, changed] of alterations(one, `${place}.${key}`)) {
      yield [at, like(members.map(([other, kept]) => [other, other === key ? changed : kept]))];
    }
  }
}

function isRead(stored: unknown) {
  try {
    return isEvidenceOf(evidenceCodec.decode(Buffer.from(JSON.stringify(stored))), row, subject);
  } catch {
    return false;
  }
}

test("nothing that evidence says can be another or be left out", () => {
  expect(isRead(JSON.parse(text))).toBe(true);
  const altered = [...alterations(JSON.parse(text))];
  expect(altered.length).toBeGreaterThan(100);
  expect(altered.filter(([, stored]) => isRead(stored)).map(([place]) => place)).toEqual([]);
});

test.each<[string, object]>([
  ["a field that the form does not have", { context: { ...context, token: "hunter2" } }],
  ["no rules for its test", { context: { ...context, test: undefined } }],
  ["the rules of a test for a review", { subject: { ...subject, scope: { kind: "review" } } }],
  ["an attempt at a save", { subject: { ...subject, scope: { kind: "save", draft: 1n, coverage: "all" } } }],
])("evidence with %s is not written", (_, changed) => {
  const write = () => evidenceCodec.encode({ ...evidence, ...changed });
  expect(write).toThrow("The evidence of a check has another form");
});

test("evidence of 16 MiB is stored, and none that is a byte longer", () => {
  const most = 16 * 1024 * 1024;
  const ofLength = (padding: number) =>
    evidenceBytes(evidenceCodec, {
      ...evidence,
      context: { ...context, settings: { id: "s1", digest: "d".repeat(padding) } },
    });
  const padding = most - ofLength(0).length;
  expect(ofLength(padding)).toHaveLength(most);
  expect(() => ofLength(padding + 1)).toThrow("cannot be stored in its length");
});
