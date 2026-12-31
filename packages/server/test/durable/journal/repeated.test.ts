import { randomUUID } from "node:crypto";

import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, onTestFinished, vi } from "vitest";

import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { statusOf } from "../../support/durable/hosted.ts";
import { storedSteps } from "../../support/durable/recorded.ts";
import { useJournals, withJournal } from "../../support/durable/recording.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { restart, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { Handler } from "../../support/durable/world.ts";

const patience = { timeout: 10_000 };

/** The library finds nothing saved for this step of the run, though it did when it read them all. */
function loseStep(id: string, step: number) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  const read = database.getOperationResultAndThrowIfCancelled.bind(database);
  const spy = vi
    .spyOn(database, "getOperationResultAndThrowIfCancelled")
    .mockImplementation(async (run, number, ...rest) => {
      const saved = await read(run, number, ...rest);
      return run === id && number === step ? undefined : saved;
    });
  onTestFinished(() => {
    spy.mockRestore();
  });
}

durableTest.for([
  { what: "its discovery", step: 0, place: "discovery of 0" },
  { what: "the entry of its task", step: 2, place: "enter of 0" },
  { what: "the open of a call", step: 3, place: "open of 0/0" },
  { what: "the result of a call", step: 4, place: "result of 0/0" },
])(
  "a run is not asked again for $what that it saved, though its task goes on",
  async ({ step, place }, { durable }) => {
    const world = scripted({ a: [toolOf("a/one")] });
    const waiting = vi.fn();
    const root: Handler = async ({ call, signal }) => {
      await settled(call("a_one", {}));
      waiting();
      if (!signal.aborted) {
        await new Promise(resolve => {
          signal.addEventListener("abort", resolve);
        });
      }
      return {};
    };
    const server = {
      connections: world.connections,
      tools: [],
      policy: () => true,
      checkOwner: () => Promise.resolve(),
    };
    const id = await startSourced(durable, server, [taskOf("root", ["a/one"])], { handlers: { root } });
    await expect.poll(() => waiting.mock.calls, patience).toHaveLength(1);
    const requests = [...world.requests];
    const saved = await storedSteps(durable.database, id);
    expect(saved).toHaveLength(5);
    await durable.runs().close(0);
    const log = await logged(async () => {
      await durable.launch();
      loseStep(id, step);
      durable.runs().ready();
      await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
    });
    await expect(durable.runs().result(id)).rejects.toThrow("internal");
    expect(world.requests).toEqual(requests);
    expect(await storedSteps(durable.database, id)).toEqual(saved);
    expect(log).toContain('"code":"replay_mismatch"');
    expect(log).toContain(`An earlier attempt had reached the step ${String(step)}: ${place}`);
  },
);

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
