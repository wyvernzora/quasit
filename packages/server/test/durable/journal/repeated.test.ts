import { randomUUID } from "node:crypto";

import { expect, vi } from "vitest";

import { storedSteps } from "../../support/durable/recorded.ts";
import { useJournals, withJournal } from "../../support/durable/recording.ts";
import { restart } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";

durableTest("a call that an earlier attempt opened is not made for its result", async ({ durable }) => {
  const id = randomUUID();
  const subject = { target: "a", leaf: true, input: {} } as const;
  const step = { protocol: 1, path: "0/0", subject } as const;
  const open = { ...step, kind: "open" } as const;
  const opened = Promise.withResolvers<undefined>();
  const first = withJournal(id, async journal => {
    const body = { name: "a", driver: "host", input: {} };
    await journal.record(0, journal.name(open), open, () => Promise.resolve(body));
    opened.resolve(undefined);
    await new Promise(() => undefined);
  });
  // The library ends the wait for the result as it closes.
  first.catch(() => undefined);
  await opened.promise;
  const write = vi.fn(() => Promise.resolve({ status: "succeeded" as const, output: {}, chargedBytes: 0 }));
  const refused = Promise.withResolvers<string>();
  useJournals(async journal => {
    await journal.record(0, journal.name(open), open, () => Promise.reject(new Error("The open is saved")));
    const result = journal.record(1, "a result", { ...step, kind: "result" }, write);
    refused.resolve(await result.then(() => "recorded", String));
  });
  await restart(durable);
  expect(await refused.promise).toBe("ReplayError: An earlier attempt had reached the step 2: result of 0/0");
  expect(write).not.toHaveBeenCalled();
  expect(await storedSteps(durable.database, id)).toEqual([
    [0, "4:discovery"],
    [1, expect.stringMatching(/^4:1:0\/0:call:/)],
  ]);
});
