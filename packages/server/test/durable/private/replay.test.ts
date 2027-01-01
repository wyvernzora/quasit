import { randomUUID } from "node:crypto";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, vi } from "vitest";

import {
  type EvaluationHost,
  evaluateRun,
  inMemoryCatalog,
  inMemoryKeyValueStore,
  inMemoryLeaseStore,
  type Journal,
  type JsonObject,
  limitsFor,
} from "@quasit/core";

import { currentTerms } from "../../../dist/durable/admission/terms.js";
import { isolatedCalls } from "../../../dist/durable/discovery/isolated.js";
import type { FrameBodies } from "../../../dist/durable/frames/kinds.js";
import { ceilingsFor } from "../../../dist/durable/journal/ceilings.js";
import { savedOperations } from "../../../dist/durable/journal/saved-steps.js";
import type { PrivateOperations } from "../../../dist/durable/private/operations.js";
import { restoredOperations } from "../../../dist/durable/private/restore.js";
import { keyValueTools } from "../../../dist/engine/tools/key-value.js";
import { leaseTools } from "../../../dist/engine/tools/lease.js";
import { builtRing } from "../../support/durable/built-ring.ts";
import { timeLeft } from "../../support/durable/clock.ts";
import { fenced } from "../../support/durable/fence.ts";
import { forge, savedBody } from "../../support/durable/forged.ts";
import { graphOf, taskOf } from "../../support/durable/graph.ts";
import { outline } from "../../support/durable/hosted.ts";
import { beforeStoring } from "../../support/durable/library.ts";
import { useJournals, withJournal } from "../../support/durable/recording.ts";
import { restart, settled } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { driverOf, type Handler } from "../../support/durable/world.ts";

const start = Date.UTC(2030, 0, 1);
const seconds = (count: number) => start + count * 1000;
/** Where the clock of a later attempt is while it goes through what is saved. */
const longAfter = seconds(36_000);

type Call = readonly [alias: string, input: JsonObject];
/** Calls that a task issues at once, by the clock that it is then. */
type Turn = readonly [at: number, ...calls: Call[]];

const notes = { namespace: "notes" };
const claim = (keys: string[], more: JsonObject = {}): Call => [
  "lease_claim",
  { entries: keys.map(key => ({ key })), ttlSeconds: 60, ...more },
];
const release = (...keys: string[]): Call => ["lease_release", { keys }];
const list = (more: JsonObject): Call => ["kv_list", { ...notes, prefix: "x:", ...more }];

const kept = { ...notes, key: "x:a", value: "kept" };
/** Has room for its input and its call, but not for the answer. */
const strict = { maxBytes: 2 + JSON.stringify(kept).length + 1 };

/** What a run does before it is stopped. Its lease of `one` ends at 61 seconds. It gives `two` back and wins it again. */
const before: readonly Turn[] = [
  [
    seconds(1),
    ["kv_set", { ...notes, key: "x:b", value: "short", ttlSeconds: 99 }],
    claim(["one", "two", "one", "three"], { limit: 2 }),
  ],
  [seconds(2), claim(["one"])],
  [seconds(3), ["strict", {}]],
  [seconds(4), release("two"), list({ limit: 1 })],
  [seconds(50), claim(["two"])],
];
/** The listing, two steps of the root, three of the task that it calls, and two of each of the seven calls of a tool. */
const savedBefore = 3 + 3 + 2 * 7;

/** What it does after that. */
const after = (at: number): readonly Turn[] => [
  [at, claim(["one", "two", "three"]), list({ after: "x:a" })],
  [seconds(100) - 1, list({})],
  [seconds(100), list({}), release("one", "two")],
  [seconds(110), ["kv_set", { ...notes, key: "x:a", value: "late" }], ["kv_get", { ...notes, key: "x:a" }]],
];

const own = [...leaseTools(inMemoryLeaseStore()), ...keyValueTools(inMemoryKeyValueStore())];
const live = own.map(({ contract }) => contract.name);
const tasks = [taskOf("root", [...live, "strict"]), taskOf("strict", ["kv/set"], { limits: strict })];
const connections = { identity: () => null };
const terms = currentTerms(graphOf(...tasks), { tools: own, policy: () => true, connections }, "private");
const recordedTools = own.map(tool => ({ ...tool, execute: () => Promise.reject(new Error("the server's own")) }));

/** A run whose clock is where its task sets it, or `longAfter` while a later attempt goes through what is saved. */
function world(turns: readonly Turn[]) {
  let now = start;
  let attempts = 0;
  const applied = vi.fn();
  const root: Handler = async ({ call }) => {
    attempts += 1;
    const ends: JsonObject[] = [];
    for (const [at, ...calls] of turns) {
      now = attempts > 1 && before.some(turn => turn[0] === at) ? longAfter : at;
      ends.push(...(await Promise.all(calls.map(([alias, input]) => settled(call(alias, input))))));
    }
    return { ends };
  };
  const drivers = { typescript: driverOf({ root, strict: ({ call }) => call("kv_set", kept) }) };
  const evaluate = async (journal: Journal, operations: PrivateOperations) => {
    const apply: PrivateOperations["apply"] = (call, refuse) => {
      applied(call.path);
      return operations.apply(call, refuse);
    };
    const attempt = { checkOwner: () => Promise.resolve(), clock: timeLeft(600_000), stop: vi.fn() };
    const guards = { ...attempt, policy: () => true, fence: fenced().fence };
    const host: EvaluationHost = {
      ...{ drivers, tasks: inMemoryCatalog(tasks), tools: recordedTools, policy: () => true, limits: limitsFor() },
      decorateEdge: isolatedCalls({ ...guards, terms, live, operations: { apply } }),
    };
    await evaluateRun(host, { task: "root", input: {}, test: { live } }, journal).result;
  };
  return { evaluate, clock: () => now, applied, attempts: () => attempts };
}

type World = ReturnType<typeof world>;

/** Stop a run right after it has stored all that it does before, and launch the library again to go on with it. */
async function stopped(
  durable: DurableWorker,
  { evaluate, clock, applied }: World,
  meanwhile?: (id: string) => Promise<void>,
) {
  const id = randomUUID();
  const reached = Promise.withResolvers<undefined>();
  beforeStoring("recordOperationResult", step => {
    if ((step as number) < savedBefore) {
      return Promise.resolve();
    }
    reached.resolve(undefined);
    return new Promise(() => undefined);
  });
  withJournal(id, evaluate, clock).catch(() => undefined);
  await reached.promise;
  expect(await outline(durable.database, id)).toHaveLength(savedBefore);
  await meanwhile?.(id);
  applied.mockClear();
  const reading = { schedule: { soonMs: [], slowMs: 1_000 }, log: vi.fn(), closing: new AbortController().signal };
  const sealing = { keys: builtRing, lineage: id, maxBytes: ceilingsFor(100_000).frame };
  useJournals(evaluate, clock, () => restoredOperations(savedOperations(id, reading), sealing, clock));
  await restart(durable);
  const end = await DBOS.retrieveWorkflow(id)
    .getResult()
    .then(() => "succeeded", String);
  return { id, end };
}

/** How every call of a tool ended, with what it did. A lease has the number of its win in place of its ID. */
async function results(durable: DurableWorker, id: string) {
  const ended: FrameBodies["result"][] = [];
  for (const [step, name] of (await outline(durable.database, id)).map(line => line.split(" ") as [string, string])) {
    const [path = "", tag] = name.split(":").slice(2);
    if (tag === "result") {
      ended.push(await savedBody({ id, step: Number(step), head: { kind: "result", path } }));
    }
  }
  const ids = new Map<string, string>();
  const numbered = (_: string, value: unknown) => {
    if (typeof value !== "string" || !/^[0-9a-f-]{36}$/.test(value)) {
      return value;
    }
    ids.set(value, ids.get(value) ?? `win ${String(ids.size)}`);
    return ids.get(value);
  };
  return JSON.parse(JSON.stringify(ended, numbered)) as object[];
}

const failed = { status: "failed", error: "limit", message: "Exceeded maxBytes" };
const lost = (alias: string) => ({ status: "failed", error: "lease_lost", message: `Lease lost: ${alias}` });
const a = { key: "x:a", value: "kept" };
const b = { key: "x:b", value: "short" };
/** What the calls before the stop answer. The fourth is applied, though its task has no room for what it answers. */
const endsBefore = [
  ...[{ output: {} }, { output: { claimed: ["one", "two"] } }, { output: { claimed: [] } }, failed],
  ...[{ output: {} }, { output: { entries: [a], next: "x:a" } }, { output: { claimed: ["two"] } }],
];

durableTest.for([
  ["just before", seconds(61) - 1, { output: { claimed: ["three"] } }],
  ["at", seconds(61), lost("lease_claim")],
] as const)("a run that goes on %s an expiry does as one that never stopped", async ([, at, claim], { durable }) => {
  const turns = [...before, ...after(at)];
  const control = world(turns);
  const other = randomUUID();
  await withJournal(other, control.evaluate, control.clock);
  const expected = await results(durable, other);
  expect(expected).toMatchObject([
    ...endsBefore,
    ...[claim, { output: { entries: [b] } }],
    // Its task catches each refusal, and what it tries after that is refused too.
    ...[{ output: { entries: [a, b] } }, { output: { entries: [a] } }, lost("lease_release")],
    ...[lost("kv_set"), { output: { found: true, value: "kept" } }],
  ]);
  const winsOfTwo = [expected[1], expected[6]].map(step => (step as FrameBodies["result"]).operation?.acquired?.at(-1));
  expect(winsOfTwo).toMatchObject([{ id: "win 1" }, { id: "win 2" }]);
  expect(expected[3]).toMatchObject({ operation: { order: 3, outcome: { status: "succeeded" } } });

  const run = world(turns);
  const { id, end } = await stopped(durable, run);
  expect(end).toBe("succeeded");
  expect(run.attempts()).toBe(2);
  expect(await results(durable, id)).toEqual(expected);
  // Nothing was executed for a saved call, and the state had what these did all the same.
  expect(control.applied.mock.calls).toHaveLength(14);
  expect(run.applied.mock.calls).toEqual(control.applied.mock.calls.slice(endsBefore.length));
});

/** The first claim, after its caller's steps and the call beside it. */
const firstClaim = { step: 6, head: { kind: "result", path: "0/1" } } as const;

durableTest(
  "a run whose receipt is not what its call does goes no further, whatever its task catches",
  async ({ durable }) => {
    const run = world([...before, ...after(seconds(61))]);
    const { id, end } = await stopped(durable, run, async stoppedId => {
      const place = { id: stoppedId, ...firstClaim };
      const { operation, ...body } = await savedBody(place);
      const acquired = operation?.acquired?.map(win => ({ ...win, id: randomUUID() }));
      const forged = { ...body, operation: { ...operation, acquired } };
      expect(await forge(durable.database, place, forged)).toMatchObject({ rowCount: 1 });
    });
    // Nothing but the release that follows shows it.
    expect(end).toContain("What is recorded of a private operation is not what it does: result of 0/4");
    // The task did not begin again, so it was told of nothing.
    expect(run.attempts()).toBe(1);
    expect(run.applied).not.toHaveBeenCalled();
    expect(await outline(durable.database, id)).toHaveLength(savedBefore);
  },
);
