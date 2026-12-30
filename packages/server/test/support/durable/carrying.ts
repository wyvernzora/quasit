import { DBOS } from "@dbos-inc/dbos-sdk";

import { journalProtocol } from "@quasit/core";

import type { FrameBodies, FrameKind } from "../../../src/durable/frames/kinds.js";
import { type FrameHead, openFrame, sealFrame } from "../../../src/durable/frames/seal.js";
import { safeFailure } from "../../../src/durable/safe-failure.js";
import { sealingKeyId } from "../../../src/durable/sealed-record.js";
import { type Step, stepNames } from "../../../src/durable/step-name.js";

import { fakeRing } from "./fake-ring.js";

/** How a run hands what it handles to the library. */
interface Carrier {
  write<K extends FrameKind>(lineage: string, head: FrameHead<K>, body: FrameBodies[K]): Promise<unknown>;
  read<K extends FrameKind>(lineage: string, head: FrameHead<K>, stored: unknown): Promise<FrameBodies[K]>;
  names(lineage: string, envelope: unknown): (step: Step) => string;
  failure(thrown: unknown): unknown;
}

export const sealed: Carrier = {
  write: (lineage, head, body) => sealFrame(head, body, { keys: fakeRing, lineage, maxBytes: 100_000 }),
  read: (lineage, head, stored) => openFrame(stored, head, { keys: fakeRing, lineage, maxBytes: 100_000 }),
  names: (lineage, envelope) =>
    stepNames({ keys: fakeRing, keyId: sealingKeyId(envelope as string), lineage, maxBytes: 1000 }),
  failure: safeFailure,
};

export const inTheClear: Carrier = {
  write: (_lineage, _head, body) => Promise.resolve(body),
  read: (_lineage, _head, stored) => Promise.resolve(stored as never),
  names: () => step => JSON.stringify(step),
  failure: thrown => thrown,
};

export const envelopeHead = { kind: "envelope", path: "0" } as const;
export const resultHead = { kind: "result", path: "0/0" } as const;

/** Something that fails with what it was given, as a tool does that quotes its input. */
function fail(text: string): never {
  throw Object.assign(new Error(text, { cause: new Error(text) }), { payload: { text } });
}

/** A run of a step that answers with its input, one that keeps a failure as its result and one that throws, as it does. */
const carrying = (carrier: Carrier) => async (envelope: unknown) => {
  const lineage = DBOS.workflowID ?? "";
  const { input } = await carrier.read(lineage, envelopeHead, envelope);
  const name = carrier.names(lineage, envelope);
  const text = input.text as string;
  const at = Date.now();
  const step = (body: () => unknown) => {
    const subject = { target: text, leaf: true, input } as const;
    const named = name({ epoch: 3, protocol: journalProtocol, ...resultHead, subject });
    return DBOS.runStep(() => Promise.resolve().then(body), { name: named });
  };
  await step(() => carrier.write(lineage, resultHead, { at, status: "succeeded", output: input, chargedBytes: 0 }));
  await step(() => {
    try {
      fail(text);
    } catch (error) {
      const errorText = (error as Error).message;
      return carrier.write(lineage, resultHead, {
        at,
        status: "failed",
        error: "tool",
        message: text,
        errorText,
        chargedBytes: 0,
      });
    }
  });
  const third = step(() => {
    try {
      fail(text);
    } catch (error) {
      throw carrier.failure(error);
    }
  });
  await third.catch(() => undefined);
  try {
    fail(text);
  } catch (error) {
    throw carrier.failure(error);
  }
};

export const sealedRun = DBOS.registerWorkflow(carrying(sealed), { name: "carrying-sealed" });
export const clearRun = DBOS.registerWorkflow(carrying(inTheClear), { name: "carrying-in-the-clear" });
