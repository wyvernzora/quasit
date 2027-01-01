import { randomUUID } from "node:crypto";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";

import { readSchedule } from "../../dist/durable/patient-read.js";
import { asAdmin } from "../support/store/admin.ts";
import { longGraceMs, promptly } from "../support/durable/closing.ts";
import { marking, preparing } from "../support/durable/evaluated.ts";
import { taskOf, toolOf } from "../support/durable/graph.ts";
import { statusOf } from "../support/durable/hosted.ts";
import { interruptions, storedSteps } from "../support/durable/recorded.ts";
import { scripted } from "../support/durable/scripted.ts";
import { outputOfRun, restart, startSourced } from "../support/durable/sourced.ts";
import { durableTest } from "../support/durable/test.ts";
import { columnsHolding, logged } from "../support/durable/traces.ts";
import type { DurableWorker } from "../support/durable/worker.ts";
import { events, type Handler } from "../support/durable/world.ts";

const patience = { timeout: 10_000 };

/** The process has one worker for all its test files, so what it waits is changed for this one alone. */
const usual = { ...readSchedule };
beforeAll(() => {
  Object.assign(readSchedule, { soonMs: [1, 1], slowMs: 10 });
});
afterAll(() => {
  Object.assign(readSchedule, usual);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const isStopped = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error("stopped"));
    });
  });

/** A run that closed in its only call, or right after it with nothing left to do. */
async function closedRun(durable: DurableWorker, isInCall: boolean) {
  let isFirst = true;
  const execute = (_: unknown, signal: AbortSignal) => (isInCall ? isStopped(signal) : Promise.resolve({ made: true }));
  const root: Handler = async ({ call, signal }) => {
    const answer = await call("a_one", {});
    if (isFirst) {
      isFirst = false;
      await isStopped(signal);
    }
    return answer;
  };
  const { connections, requests } = scripted({ a: [toolOf("a/one", { execute })] });
  const server = { connections, tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  const id = await startSourced(durable, server, [taskOf("root", ["a/one"])], { handlers: { root } });
  await expect.poll(() => storedSteps(durable.database, id), patience).toHaveLength(isInCall ? 4 : 5);
  await durable.runs().close(0);
  return { id, requests };
}

function launched() {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  return database;
}

const questions = ["checkIfCanceled", "getWorkflowOwner"] as const;
type Question = (typeof questions)[number];

/** Do this before each answer to the question about the run, with the number of times that it was asked. */
function beforeAnswer(id: string, question: Question, act: (asked: number) => unknown) {
  const database = launched();
  const ask = database[question].bind(database) as (run: string) => Promise<never>;
  let asked = 0;
  vi.spyOn(database, question).mockImplementation(async (run: string) => {
    if (run === id) {
      asked += 1;
      await act(asked);
    }
    return ask(run);
  });
  return () => asked;
}

const databaseError = (code: string) => Object.assign(new Error("sentinel"), { code });

/** The question fails from its nth time on, so often. */
const failFrom =
  (nth: number, times = Infinity, code = "57014") =>
  (asked: number) => {
    if (asked >= nth && asked < nth + times) {
      throw databaseError(code);
    }
  };

const waiting = '"msg":"run waiting for the check of its owner","code":"owner_check_unavailable"';
const marks = {
  "in its call": { reason: "unanswered_call", position: 3, path: "0/0", count: 1 },
  "after its call": { reason: "ambiguous_stop", position: 1, path: "0", count: 1 },
};

/** Where a run was when it closed: in its only call, or right after it with nothing left to do. */
type Stop = keyof typeof marks;

async function endsInterrupted(durable: DurableWorker, id: string, stop: Stop) {
  await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
  await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
  expect(await interruptions(durable.database, id)).toEqual([marks[stop]]);
}

/** The saved steps cannot be read once. */
function loseSteps() {
  vi.spyOn(launched(), "getAllOperationResults").mockRejectedValueOnce(new LibraryError.DBOSQueryTimeoutError(1));
}

/** The run cannot be marked once. */
function loseMark() {
  vi.spyOn(marking, "send").mockRejectedValueOnce(databaseError("ECONNRESET"));
}

const nothing = () => undefined;

const inCall = "in its call" as const;
const afterCall = "after its call" as const;

/**
 * The places at which both questions are asked, in one way, so that each place has only one of them fail. They are
 * asked once before the steps are read, then after each of the four or five and after there is no other.
 */
const places = [
  { when: "before its steps are read", question: "checkIfCanceled", stop: inCall, nth: 1, lose: nothing },
  { when: "after its steps are read", question: "getWorkflowOwner", stop: inCall, nth: 6, lose: nothing },
  { when: "after its steps are read", question: "checkIfCanceled", stop: afterCall, nth: 7, lose: nothing },
  { when: "after its mark", question: "getWorkflowOwner", stop: inCall, nth: 7, lose: nothing },
  { when: "between two tries to mark it", question: "checkIfCanceled", stop: inCall, nth: 7, lose: loseMark },
  { when: "between two reads of its steps", question: "getWorkflowOwner", stop: afterCall, nth: 2, lose: loseSteps },
] as const;
/** The first question about a cancellation comes before the run's body is called. */
const nthOf = (question: Question, nth: number) => (question === "checkIfCanceled" ? nth + 1 : nth);

interface Waiting {
  readonly question: Question;
  readonly nth: number;
  readonly lose?: () => void;
  readonly end: () => Promise<void>;
}

/** Ask a run again that waits for this question from its nth time on. The log says so once, and nothing of the error. */
async function waitsFor(durable: DurableWorker, id: string, { question, nth, lose = nothing, end }: Waiting) {
  const log = await logged(async () => {
    await durable.launch();
    beforeAnswer(id, question, failFrom(nthOf(question, nth), 5));
    lose();
    durable.runs().ready();
    await end();
  });
  expect(log.split(waiting)).toHaveLength(2);
  expect(log).not.toContain('"level":"error"');
  expect(log).not.toContain("sentinel");
}

durableTest.for(places)(
  "a run closed $stop waits for $question that fails $when",
  async ({ stop, nth, lose, question }, { durable }) => {
    const { id, requests } = await closedRun(durable, stop === inCall);
    const before = [...requests];
    await waitsFor(durable, id, { question, nth, lose, end: () => endsInterrupted(durable, id, stop) });
    expect(requests).toEqual(before);
  },
);

durableTest.for(questions)(
  "a run that saved nothing waits for a %s that fails after its tasks are read",
  async (question, { durable }) => {
    const { id } = await closedRun(durable, false);
    await asAdmin("DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1", durable.database, [id]);
    const end = async () => {
      expect(await outputOfRun(durable, id)).toEqual({ made: true });
    };
    await waitsFor(durable, id, { question, nth: 3, end });
    expect(await interruptions(durable.database, id)).toEqual([]);
  },
);

durableTest.for(questions)("a run whose %s is refused for good ends at once", async (question, { durable }) => {
  const { id } = await closedRun(durable, true);
  await durable.launch();
  // What it is refused for is the error of its query alone, also when that one names another that would pass.
  const refused = Object.assign(new Error("sentinel", { cause: databaseError("57014") }), { code: "42501" });
  const asked = beforeAnswer(id, question, count => {
    if (count === nthOf(question, 1)) {
      throw refused;
    }
  });
  const log = await logged(async () => {
    durable.runs().ready();
    await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
  });
  await expect(durable.runs().result(id)).rejects.toThrow("internal");
  expect(asked()).toBe(nthOf(question, 1));
  expect(await interruptions(durable.database, id)).toEqual([]);
  expect(log).toContain('"code":"evaluation_failed"');
});

durableTest(
  "a run that cannot be asked at first whether it was cancelled ends without the error's text",
  async ({ durable }) => {
    const { id } = await closedRun(durable, false);
    await durable.launch();
    const text = `sentinel-${randomUUID()}`;
    beforeAnswer(id, "checkIfCanceled", asked => {
      if (asked === 1) {
        throw Object.assign(new Error(text), { code: "57014" });
      }
    });
    const log = await logged(async () => {
      durable.runs().ready();
      await expect.poll(() => statusOf(durable.database, id), patience).toBe("ERROR");
    });
    expect(await columnsHolding(text, durable.database)).toEqual([]);
    expect(log).not.toContain(text);
    await expect(durable.runs().result(id)).rejects.toThrow("internal");
  },
);

durableTest("a run that cannot be asked at first while the runs close stays pending", async ({ durable }) => {
  const { id } = await closedRun(durable, false);
  await durable.launch();
  const closed = Promise.withResolvers<undefined>();
  beforeAnswer(id, "checkIfCanceled", asked => {
    if (asked === 1) {
      durable
        .runs()
        .close(longGraceMs)
        .then(() => {
          closed.resolve(undefined);
        }, closed.reject);
      throw databaseError("57014");
    }
  });
  durable.runs().ready();
  await promptly(closed.promise);
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  await durable.launch();
  durable.runs().ready();
  await endsInterrupted(durable, id, afterCall);
});

durableTest.for(questions)(
  "a close ends the wait of a run for its %s, which stays pending",
  async (question, { durable }) => {
    const { id } = await closedRun(durable, true);
    const saved = await storedSteps(durable.database, id);
    await durable.launch();
    const asked = beforeAnswer(id, question, failFrom(nthOf(question, 1)));
    const thrown = events.length;
    durable.runs().ready();
    await expect.poll(asked, patience).toBeGreaterThan(5);
    // Many times as long as a pause, since the run holds the close up.
    const closed = durable.runs().close(500);
    const askedByThen = asked();
    await closed;
    expect(asked()).toBe(askedByThen);
    expect(events.slice(thrown)).toEqual([]);
    expect(await statusOf(durable.database, id)).toBe("PENDING");
    expect(await interruptions(durable.database, id)).toEqual([]);
    expect(await storedSteps(durable.database, id)).toEqual(saved);
    await durable.launch();
    durable.runs().ready();
    await endsInterrupted(durable, id, inCall);
  },
);

/** Count the reads of the run's stored tasks. */
function countLoads(id: string) {
  const prepare = preparing.get(id);
  const load = vi.fn();
  preparing.set(id, async sealed => {
    const run = await (prepare?.(sealed) ?? Promise.reject(new Error("The run is not of this process")));
    load.mockImplementation(run.load);
    return { ...run, load };
  });
  return () => load.mock.calls.length;
}

durableTest.for(questions)(
  "a run that closes while it asks for %s asks for nothing more",
  async (question, { durable }) => {
    const { id } = await closedRun(durable, false);
    await durable.launch();
    const loads = countLoads(id);
    const other = beforeAnswer(id, question === "getWorkflowOwner" ? "checkIfCanceled" : "getWorkflowOwner", nothing);
    const closed = Promise.withResolvers<undefined>();
    beforeAnswer(id, question, asked => {
      if (asked === nthOf(question, 1)) {
        durable
          .runs()
          .close(500)
          .then(() => {
            closed.resolve(undefined);
          }, closed.reject);
      }
    });
    durable.runs().ready();
    await closed.promise;
    expect({ other: other(), loads: loads() }).toEqual({ other: question === "getWorkflowOwner" ? 2 : 0, loads: 0 });
    expect(await statusOf(durable.database, id)).toBe("PENDING");
    await durable.launch();
    durable.runs().ready();
    await endsInterrupted(durable, id, afterCall);
  },
);

const takeOver = ({ database }: DurableWorker, id: string) =>
  asAdmin("UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = $1", database, [id]);

durableTest.for([
  {
    what: "cancelled",
    question: "getWorkflowOwner",
    change: (durable: DurableWorker, id: string) => durable.runs().cancel(id),
    end: "has been cancelled",
  },
  { what: "taken over", question: "checkIfCanceled", change: takeOver, end: "is no longer owned by this execution" },
] as const)("a run that is $what while it waits for its $question ends as that", async (given, { durable }) => {
  const { question, change, end } = given;
  const { id } = await closedRun(durable, true);
  await durable.launch();
  let isBroken = true;
  const asked = beforeAnswer(id, question, count => {
    if (isBroken) {
      failFrom(nthOf(question, 1))(count);
    }
  });
  const thrown = events.length;
  durable.runs().ready();
  await expect.poll(asked, patience).toBeGreaterThan(5);
  await change(durable, id);
  // Whether it was cancelled is asked for again before its owner, which need not be known for it.
  isBroken = question === "getWorkflowOwner";
  await expect.poll(() => events.slice(thrown), patience).toEqual([`threw Error: Workflow ${id} ${end}`]);
  expect(await interruptions(durable.database, id)).toEqual([]);
  await durable.runs().cancel(id);
  await restart(durable);
});
