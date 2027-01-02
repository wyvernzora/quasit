import { expect, it } from "vitest";

import { openFrame } from "../../../src/durable/frames/seal.js";
import { openRecord, sealRecord } from "../../../src/durable/sealed-record.js";
import { stepNames } from "../../../src/durable/step-name.js";
import { openAnswer, sealAnswer, type WaitAnswer, type WaitingCall } from "../../../src/durable/waits/answer.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { refusal } from "../../support/durable/refused.js";

const nameOf = stepNames({ keys: fakeRing, keyId: "fake-new", lineage: "run-1", maxBytes: 1000 });
/** The name of the step that asks. */
const asking = (title: string) =>
  nameOf({
    ...{ epoch: 4, protocol: 4, path: "0/2", kind: "open" },
    subject: { target: "approval", leaf: true, input: { title, details: "All of it" } },
  });

const operation = { position: 5, name: asking("Delete it?") };
const call = { runId: "run-1", path: "0/2", operation };
const answer = { decision: "approved", actor: "ada", note: "é 😀" } as const;
/** Written out, since an answer that was stored has to open for as long as its run is kept. */
const place = { lineage: "run-1", path: "0/2", kind: "wait answer", version: 1, operation };
const sealing = { keys: fakeRing, maxBytes: 16_384 };

it.each<WaitAnswer>([answer, { decision: "refused", actor: "ada" }])("opens %o for its call", async given => {
  const sealed = await sealAnswer(given, call, fakeRing);
  expect(await openAnswer(sealed, call, fakeRing)).toEqual(given);
  expect(await openRecord(sealed, place, sealing)).toBe(JSON.stringify(given));
});

const openFor = (other: Partial<WaitingCall>) => (sealed: string) =>
  openAnswer(sealed, { ...call, ...other }, fakeRing);
const openAs = {
  "the answer to another question at its place": openFor({ operation: { ...operation, name: asking("Publish it?") } }),
  "the answer to its question at another position": openFor({ operation: { ...operation, position: 6 } }),
  "the answer to its question in another run": openFor({ runId: "run-2" }),
  "the answer to another call": openFor({ path: "0/3" }),
  "the result of its step": (sealed: string) =>
    openFrame(sealed, { kind: "result", path: call.path, operation }, { ...sealing, lineage: call.runId }),
};

it.each(Object.entries(openAs))("does not open as %s", async (_, open) => {
  const sealed = await sealAnswer(answer, call, fakeRing);
  expect((await refusal(open(sealed))).code).toBe("record_unreadable");
});

it("seals no answer over 16 KiB, in bytes", async () => {
  const room = 16_384 - Buffer.byteLength(JSON.stringify(answer));
  const longest = { ...answer, note: answer.note + "x".repeat(room) };
  expect(await openAnswer(await sealAnswer(longest, call, fakeRing), call, fakeRing)).toEqual(longest);
  const longer = sealAnswer({ ...longest, note: `${longest.note}x` }, call, fakeRing);
  expect((await refusal(longer)).code).toBe("record_too_large");
});

it.each([
  ["no JSON", "sentinel"],
  ["no object", "null"],
  ["no actor", '{"decision":"approved"}'],
  ["another decision", '{"decision":"sentinel","actor":"ada"}'],
  ["a note that is no text", '{"decision":"approved","actor":"ada","note":1}'],
  ["another member", '{"decision":"approved","actor":"ada","sentinel":1}'],
])("refuses a sealed text with %s, and quotes nothing of it", async (_, text) => {
  const refused = await refusal(openAnswer(await sealRecord(text, place, sealing), call, fakeRing));
  expect(refused.code).toBe("record_invalid");
  expect(refused.message).not.toContain("sentinel");
});
