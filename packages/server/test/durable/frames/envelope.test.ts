import { expect, it } from "vitest";

import { limitsFor } from "@quasit/core";

import { maxEnvelopeBytes, openEnvelope, sealEnvelope } from "../../../src/durable/frames/envelope.js";
import { frameText, frameVersion } from "../../../src/durable/frames/seal.js";
import { sealRecord } from "../../../src/durable/sealed-record.js";
import { bare } from "../../support/durable/bare.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { refusal } from "../../support/durable/refused.js";

const sealing = { keys: fakeRing, lineage: "run-1" };
const body = {
  ...bare,
  task: "jobs/one",
  input: { text: "more than one byte" },
  limits: limitsFor({ maxBytes: 1 }),
  snapshot: { tasks: [{ revision: "0123456789abcdef".repeat(4), digest: "fedcba9876543210".repeat(4) }] },
};

const envelopeText = (envelope: typeof body) => frameText({ kind: "envelope", path: "0" }, envelope, maxEnvelopeBytes);

it("an envelope opens without its run's limits being known, however low they are", async () => {
  await expect(sealEnvelope(body, sealing).then(sealed => openEnvelope(sealed, sealing))).resolves.toEqual(body);
});

it("an envelope of the earlier version does not open", async () => {
  expect(frameVersion).toBe(12);
  const place = { lineage: "run-1", path: "0", kind: "envelope", version: frameVersion };
  const text = envelopeText(body);
  const seal = (version: number) => sealRecord(text, { ...place, version }, { keys: fakeRing, maxBytes: 10_000 });
  expect(await openEnvelope(await seal(frameVersion), sealing)).toEqual(body);
  expect((await refusal(openEnvelope(await seal(frameVersion - 1), sealing))).code).toBe("record_unreadable");
});

it("the largest input takes half of the largest envelope, and one byte more in all is refused", async () => {
  expect(maxEnvelopeBytes).toBe(2 * 67_108_864);
  const planned = (text: string) => ({
    ...body,
    test: { live: [], answers: { a: [{ output: { text } }] }, modelGrants: [] },
  });
  const left = maxEnvelopeBytes - Buffer.byteLength(envelopeText(planned("")));
  const largest = planned("x".repeat(left));
  const opened = await openEnvelope(await sealEnvelope(largest, sealing), sealing);
  // Compared as one value, since a difference in so long a text would be printed.
  expect(opened.test?.answers.a?.[0]?.output.text === "x".repeat(left)).toBe(true);
  expect((await refusal(sealEnvelope(planned("x".repeat(left + 1)), sealing))).code).toBe("record_too_large");
});
