import { randomUUID } from "node:crypto";

import { expect } from "vitest";

import { savedBody } from "../../support/durable/forged.ts";
import { withJournal } from "../../support/durable/recording.ts";
import { durableTest } from "../../support/durable/test.ts";
import { columnsHolding } from "../../support/durable/traces.ts";

const input = { entries: [{ key: "sentinel" }], ttlSeconds: 60 };
const subject = { target: "lease/claim", leaf: true, mode: "live", input } as const;
const step = { protocol: 4, path: "0/0", kind: "result", subject } as const;
const failure = { status: "failed", error: "limit", message: "Exceeded maxBytes", chargedBytes: 0 } as const;

durableTest(
  "what a call did is saved with its result, whatever that says, and core is not told",
  async ({ durable }) => {
    const id = randomUUID();
    await withJournal(
      id,
      async (journal, operations) => {
        const write = async () => {
          await operations.apply({ path: "0/0", at: 5, tool: "lease/claim", input });
          return failure;
        };
        const told = await journal.record(0, journal.name(step), step, write);
        expect(told).toEqual({ ...failure, at: expect.any(Number) as number });
        // Taken with the result, so that it cannot be taken for that of another.
        expect(operations.receiptOf("0/0")).toBeUndefined();
      },
      () => 5,
    );
    const saved = await savedBody({ id, step: 1, head: { kind: "result", path: "0/0" } });
    expect(saved).toMatchObject({
      ...failure,
      operation: { at: 5, order: 0, acquired: [{ key: "sentinel", expiresAt: 60_005, position: 0 }] },
    });
    expect(await columnsHolding("sentinel", durable.database)).toEqual([]);
  },
);
