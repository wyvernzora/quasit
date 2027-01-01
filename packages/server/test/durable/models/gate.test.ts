import { expect, it, type Mock, onTestFinished, vi } from "vitest";

import { requestSender } from "@quasit/connections";

import { RepeatedAttemptError } from "../../../dist/durable/host/model-spend.js";
import { chargingGate } from "../../../dist/durable/models/gate.js";
import { guardedTransport } from "../../../dist/durable/models/transport.js";
import { charged, look } from "../../support/durable/asking-models.ts";
import { ask } from "../../support/durable/cancelling.ts";
import { patience } from "../../support/durable/hosted.ts";
import { type OwnedRun, ownedRun } from "../../support/durable/local-changes.ts";
import { changeHost, type Send } from "../../support/durable/local-writes.ts";
import { modelServer } from "../../support/durable/model-server.ts";
import { cancel, goingOn, runsTime, soon, takeOver } from "../../support/durable/sending.ts";

const grant = { task: "jobs/root", revision: "r1", provider: "fake", model: "small" };
const path = "0/0";
const wholeMs = 600_000;
const libraryError = new Error("The library says that the run is another's");

/** Requests of one run to a provider on loopback. */
async function askingWorld() {
  onTestFinished(runsTime.reset);
  const world = await ownedRun();
  const provider = await modelServer(look, look);
  const sender = requestSender();
  onTestFinished(() => sender.close());
  const task = new AbortController();
  const stop = vi.fn();
  const handedOff = new Set<string>();
  const late = new Set<Promise<unknown>>();
  const stops = goingOn();
  const checkOwner = () => Promise.reject(libraryError);
  const operations = { refuseLost: vi.fn() };
  const run = { ...stops, stop, handedOff, late, checkOwner, operations } as unknown as Parameters<
    typeof chargingGate
  >[1];
  /** Send the request of this number, and let something happen before its first byte. */
  const send = async (attempt: number, maxRequests = 2, between?: Between) => {
    let come = 0;
    const meet: Send = async (text, query) => {
      const answer = await query();
      if (between && text.startsWith(between.at) && ++come === between.nth) {
        await between.act({ world, task, operations });
      }
      return answer;
    };
    const host = { ...changeHost(world.database, world.pool, meet), db: world.pool };
    const spending = { host, owner: () => world.owner, leases: () => [], reading: soon };
    const invocation = { signal: task.signal, limits: {} as never };
    const allowance = { grant, limits: { maxRequests, maxTokens: 100, tokenCeiling: "soft" as const } };
    const issued = { path } as Parameters<typeof chargingGate>[2]["issued"];
    const { gate } = chargingGate(spending, run, { invocation, issued, attempt, allowance });
    const transport = guardedTransport(sender, gate);
    const outcome = await transport.fetch(provider.url, { method: "POST", body: "{}" }).then(
      async response => (await response.text()).length > 0 && "answered",
      (error: unknown) => error,
    );
    return { outcome, end: transport.end() };
  };
  return { send, stop, task, handedOff, late, provider, received: provider.received, database: world.database };
}

interface Between {
  readonly at: "BEGIN" | "COMMIT";
  readonly nth: number;
  readonly act: (on: { world: OwnedRun; task: AbortController; operations: { refuseLost: Mock } }) => unknown;
}

/** The second transaction is the check, so this comes between it and the charge. */
const beforeCheck = (act: Between["act"]): Between => ({ at: "BEGIN", nth: 2, act });
/** And this between the check and the first byte. */
const afterCheck = (act: Between["act"]): Between => ({ at: "COMMIT", nth: 2, act });

const taskStopped = new Error("The task was stopped");
const leaseLost = new Error("A lease of the private state was lost");

it.each<{ what: string; between: Between; error: unknown; stops?: unknown }>([
  {
    what: "another execution took its run",
    between: beforeCheck(({ world: { database, owner } }) => takeOver(database, owner.id)),
    ...{ error: libraryError, stops: libraryError },
  },
  {
    what: "its run was cancelled",
    between: beforeCheck(({ world: { database, owner } }) => cancel(database, owner.id)),
    ...{ error: libraryError, stops: libraryError },
  },
  {
    what: "its task was stopped",
    between: beforeCheck(({ task }) => {
      task.abort(taskStopped);
    }),
    error: taskStopped,
  },
  {
    what: "its task was stopped once it was checked",
    between: afterCheck(({ task }) => {
      task.abort(taskStopped);
    }),
    error: taskStopped,
  },
  {
    what: "the time of its run was over once it was checked",
    between: afterCheck(() => {
      runsTime.block(wholeMs);
    }),
    error: expect.objectContaining({ code: "timeout" }),
  },
  {
    what: "a lease of its private state was lost once it was checked",
    between: afterCheck(({ operations }) => {
      operations.refuseLost.mockImplementation(() => {
        throw leaseLost;
      });
    }),
    error: leaseLost,
  },
])("a request that was charged is not sent when $what", async ({ between, error, stops }) => {
  const { send, stop, handedOff, late, received, database } = await askingWorld();
  // All of it can be sent, unless something happens.
  expect(await send(0)).toEqual({ outcome: "answered", end: "answered" });
  expect(handedOff).toEqual(new Set([path]));
  handedOff.clear();
  const { outcome } = await send(1, 2, between);
  expect(outcome).toEqual(error);
  expect(received).toHaveLength(1);
  expect(handedOff).toEqual(new Set());
  expect(stop.mock.calls).toEqual(stops === undefined ? [] : [[stops]]);
  // Nothing takes the charge back.
  expect(await charged(database)).toEqual([
    ["0 0", null],
    ["0 1", null],
  ]);
  await expect.poll(() => late.size).toBe(0);
});

it("a request whose run is asked to be cancelled waits without a connection until its task is stopped", async () => {
  const { send, stop, task, late, received } = await askingWorld();
  let isAsked = false;
  const between = beforeCheck(async ({ world }) => {
    await ask(world, world.owner.id);
    isAsked = true;
  });
  let isTold = false;
  const sending = send(0, 2, between).finally(() => {
    isTold = true;
  });
  await expect.poll(() => isAsked && late.size, patience).toBe(0);
  await new Promise(setImmediate);
  expect(isTold).toBe(false);
  task.abort(taskStopped);
  expect(await sending).toMatchObject({ outcome: taskStopped });
  expect(stop).not.toHaveBeenCalled();
  expect(received).toEqual([]);
});

it("a request whose connection is lost while it is charged is told of only once that is decided", async () => {
  const { send, stop, late, provider, database } = await askingWorld();
  let isTold = false;
  const early: boolean[] = [];
  const act = async () => {
    provider.disconnect();
    await expect.poll(() => late.size, patience).toBe(0);
    await new Promise(setImmediate);
    early.push(isTold);
  };
  const sendCut = () => {
    isTold = false;
    return send(0, 2, { at: "BEGIN", nth: 1, act }).finally(() => {
      isTold = true;
    });
  };
  const lost = expect.objectContaining({ message: "The connection was lost before the request" }) as unknown;
  expect(await sendCut()).toEqual({ outcome: lost, end: "unsent" });
  expect(await charged(database)).toEqual([["0 0", null]]);
  expect(stop).not.toHaveBeenCalled();
  // What refuses the charge comes before the loss.
  const { outcome } = await sendCut();
  expect(outcome).toBeInstanceOf(RepeatedAttemptError);
  expect(stop.mock.calls).toEqual([[outcome]]);
  expect(early).toEqual([false, false]);
  expect(provider.received).toEqual([]);
});

it("a request over its grant is refused to its task, and one that was charged before stops the run", async () => {
  const { send, stop, received, database } = await askingWorld();
  await send(0, 1);
  const over = await send(1, 1);
  expect(over).toMatchObject({ outcome: { code: "limit" }, end: { refusal: { code: "limit" } } });
  expect(stop).not.toHaveBeenCalled();
  const { outcome } = await send(0);
  expect(outcome).toBeInstanceOf(RepeatedAttemptError);
  expect(stop.mock.calls).toEqual([[outcome]]);
  expect(received).toHaveLength(1);
  expect(await charged(database)).toEqual([["0 0", null]]);
});
